import "server-only";
import { prisma } from "@/lib/db";
import { evaluateAuditPublishGate } from "@/lib/tests/publish-gate";

/**
 * Scheduled tests: a test made for a set time (its openTime) stays a draft
 * until then, so the team can keep adding and correcting questions; students
 * already see it as "Upcoming" (not openable). At the set time it publishes
 * itself, and from then on it can no longer be changed.
 */

type EditableLike = {
  status?: string | null;
  openTime?: Date | string | null;
  archived?: boolean | null;
  _count?: { attempts?: number } | null;
  attemptsCount?: number | null;
};

/**
 * Checks whether a test's questions and structure can be edited by an author/admin.
 *
 * Rules:
 * 1. An archived test is NEVER editable.
 * 2. A test with student attempts is NEVER editable (to protect integrity of submissions).
 * 3. A test with a scheduled start time (openTime):
 *    - Editable as long as now < openTime (even if status is PUBLISHED for student visibility or DRAFT).
 *    - Once now >= openTime, question authoring is locked automatically.
 * 4. A test without openTime:
 *    - Editable while status is DRAFT (or not explicitly locked/published/archived).
 *    - Once published without a scheduled time, it is live immediately, so questions cannot be changed.
 */
export function isTestEditable(test: EditableLike, now: Date = new Date()): boolean {
  if (!test) return false;
  if (test.archived || test.status === "ARCHIVED") return false;

  const attempts = test._count?.attempts ?? test.attemptsCount ?? 0;
  if (attempts > 0) return false;

  if (test.openTime) {
    const openMs = new Date(test.openTime).getTime();
    if (!Number.isNaN(openMs)) {
      return now.getTime() < openMs;
    }
  }

  return test.status === "DRAFT" || !test.status;
}

/** Why the test can no longer be changed (null when it can). */
export function testLockedReason(test: EditableLike, now: Date = new Date()): string | null {
  if (isTestEditable(test, now)) return null;

  if (test.archived || test.status === "ARCHIVED") {
    return "This test is archived — questions can no longer be changed.";
  }

  const attempts = test._count?.attempts ?? test.attemptsCount ?? 0;
  if (attempts > 0) {
    return "This test already has student attempts — questions can no longer be changed.";
  }

  if (test.openTime) {
    const openMs = new Date(test.openTime).getTime();
    if (!Number.isNaN(openMs) && now.getTime() >= openMs) {
      return `This test started at ${formatIst(test.openTime)} — questions can no longer be changed.`;
    }
  }

  return "This test is published — questions can no longer be changed.";
}
export const testStartedReason = testLockedReason;

export function formatIst(d: Date | string): string {
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export type PublishResult = { ok: true } | { ok: false; status: number; error: string; criticalIssuesCount?: number };

/**
 * Publishes one draft test: every section needs questions; the questions in
 * it are published with it. Enforces quality audit gate if critical issues exist.
 */
export async function publishTestNow(testId: string, actorUserId: string | null): Promise<PublishResult> {
  const test = await prisma.test.findUnique({
    where: { id: testId },
    include: {
      sections: {
        include: {
          questions: {
            include: { question: { select: { isPublished: true, status: true } } },
          },
        },
      },
    },
  });

  if (!test) return { ok: false, status: 404, error: "Test not found" };
  if (test.status !== "DRAFT") return { ok: false, status: 409, error: "This test has already been published." };
  if (test.sections.length === 0) return { ok: false, status: 400, error: "Cannot publish test without any sections or questions configured." };

  const totalQuestions = test.sections.reduce((sum, s) => sum + s.questions.length, 0);
  if (totalQuestions === 0) return { ok: false, status: 400, error: "Add at least one question before publishing." };
  const empty = test.sections.find((s) => s.questions.length === 0);
  if (empty) {
    return { ok: false, status: 400, error: `Section "${empty.name || "Unnamed Section"}" has no questions assigned. Every section must have questions.` };
  }
  const overflow = test.sections.find((s) => (s.targetCount ?? 0) > 0 && s.questions.length > (s.targetCount ?? 0));
  if (overflow) {
    return {
      ok: false,
      status: 422,
      error: `Section "${overflow.name || "Unnamed Section"}" has ${overflow.questions.length}/${overflow.targetCount} questions. Remove excess questions before publishing.`,
    };
  }

  // Module 11 Quality Audit Gate: Enforce fresh COMPLETED active report validation.
  // OUTDATED audits and missing/mismatched/non-COMPLETED reports fail safe (422).
  let activeReportForGate = null;
  if (test.auditStatus === "FLAGGED" && test.lastAuditReportId) {
    const reportRow = await prisma.testAuditReport.findFirst({
      where: {
        id: test.lastAuditReportId,
        testId,
        status: "COMPLETED",
      },
      select: { id: true, testId: true, status: true },
    });
    if (reportRow) {
      const unresolvedCriticalCount = await prisma.testQuestionAudit.count({
        where: {
          reportId: reportRow.id,
          severity: "CRITICAL",
          status: { notIn: ["VERIFIED", "IGNORED", "RESOLVED"] },
        },
      });
      activeReportForGate = {
        id: reportRow.id,
        testId: reportRow.testId,
        status: reportRow.status,
        unresolvedCriticalCount,
      };
    }
  }

  const gate = evaluateAuditPublishGate({
    testId,
    auditStatus: test.auditStatus,
    lastAuditReportId: test.lastAuditReportId,
    activeReport: activeReportForGate,
  });
  if (!gate.allowed) {
    return {
      ok: false,
      status: gate.status,
      error: gate.error,
      ...(gate.criticalIssuesCount !== undefined ? { criticalIssuesCount: gate.criticalIssuesCount } : {}),
    };
  }

  const publishedBy = actorUserId ?? test.createdById ?? null;
  const unpublished = test.sections.flatMap((s) =>
    s.questions.filter((sq) => !sq.question.isPublished || sq.question.status !== "PUBLISHED").map((sq) => sq.questionId)
  );

  // Only one caller wins when several publish at the same moment (status still DRAFT).
  const won = await prisma.$transaction(async (tx) => {
    const res = await tx.test.updateMany({ where: { id: testId, status: "DRAFT" }, data: { status: "PUBLISHED" } });
    if (res.count === 0) return false;
    if (unpublished.length > 0) {
      await tx.question.updateMany({
        where: { id: { in: unpublished } },
        data: { isPublished: true, status: "PUBLISHED", publishedAt: new Date(), ...(publishedBy && { publishedById: publishedBy }) },
      });
    }
    return true;
  });
  if (!won) return { ok: false, status: 409, error: "This test has already been published." };

  await prisma.auditLog.create({
    data: {
      userId: actorUserId,
      action: actorUserId ? "TEST_PUBLISHED" : "TEST_AUTO_PUBLISHED",
      entityType: "Test",
      entityId: testId,
      metadata: {
        questionCount: totalQuestions,
        sectionsCount: test.sections.length,
        templateId: test.templateId,
        ...(test.openTime && { openTime: test.openTime.toISOString() }),
      },
    },
  });
  return { ok: true };
}

/**
 * Publishes every draft test whose set time has come.
 */
export async function publishDueTests(options?: {
  testIds?: string[];
  chapterId?: string;
  batchScheduleId?: string;
  now?: Date;
}): Promise<number> {
  const now = options?.now ?? new Date();
  const where: any = {
    status: "DRAFT",
    archived: false,
    openTime: { lte: now },
  };

  if (options?.testIds && options.testIds.length > 0) {
    where.id = { in: options.testIds };
  } else if (options?.chapterId) {
    where.chapterId = options.chapterId;
  } else if (options?.batchScheduleId) {
    where.batchScheduleId = options.batchScheduleId;
  }

  const due = await prisma.test.findMany({
    where,
    select: { id: true },
    take: 50,
  });

  let published = 0;
  for (const t of due) {
    const r = await publishTestNow(t.id, null);
    if (r.ok) published++;
  }
  return published;
}
