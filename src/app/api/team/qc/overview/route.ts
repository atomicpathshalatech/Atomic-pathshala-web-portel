import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";

export const dynamic = "force-dynamic";

// Counts for the QC dashboard: where the Question Bank stands, what is waiting
// for a person, and what the reviews have cost so far.
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_VERIFY);

    const [byStatus, bySubject, chapters, corrections, activeQuestions, usage, usageOk] = await Promise.all([
      prisma.question.groupBy({ by: ["qcStatus"], _count: { _all: true } }),
      prisma.question.groupBy({ by: ["subject", "qcStatus"], _count: { _all: true } }),
      prisma.question.groupBy({ by: ["subject", "chapter"], _count: { _all: true }, orderBy: [{ subject: "asc" }, { chapter: "asc" }] }),
      prisma.qcCorrection.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.question.findMany({
        where: { qcStatus: { in: ["FAILED", "NEEDS_HUMAN_REVIEW", "EXPERT_DONE"] }, qcHash: { not: null } },
        select: { id: true, qcHash: true },
      }),
      prisma.aiUsageLog.groupBy({ by: ["feature", "model"], _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true, durationMs: true } }),
      prisma.aiUsageLog.count({ where: { ok: false } }),
    ]);

    // Aggregate only active findings from the latest review matching each
    // unresolved question's current qcHash (excluding rejected/historical findings).
    const activeHashByQ = new Map(activeQuestions.map((q) => [q.id, q.qcHash!]));
    const activeIds = activeQuestions.map((q) => q.id);
    const categoryCounts = new Map<string, number>();
    if (activeIds.length > 0) {
      const reviews = await prisma.qcReview.findMany({
        where: { questionId: { in: activeIds } },
        orderBy: { createdAt: "desc" },
        select: {
          questionId: true,
          agent: true,
          contentHash: true,
          findings: { select: { category: true, directorDecision: true } },
        },
      });
      const seenAgent = new Set<string>();
      for (const rev of reviews) {
        if (rev.contentHash !== activeHashByQ.get(rev.questionId)) continue;
        const key = `${rev.questionId}::${rev.agent}`;
        if (seenAgent.has(key)) continue;
        seenAgent.add(key);
        for (const f of rev.findings) {
          if (f.directorDecision === "REJECT") continue;
          categoryCounts.set(f.category, (categoryCounts.get(f.category) ?? 0) + 1);
        }
      }
    }
    const findings = Array.from(categoryCounts.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    const statusCounts: Record<string, number> = {};
    for (const row of byStatus) statusCounts[row.qcStatus ?? "UNREVIEWED"] = (statusCounts[row.qcStatus ?? "UNREVIEWED"] ?? 0) + row._count._all;
    const subjects: Record<string, Record<string, number>> = {};
    for (const row of bySubject) {
      const s = (subjects[row.subject] ??= {});
      s[row.qcStatus ?? "UNREVIEWED"] = (s[row.qcStatus ?? "UNREVIEWED"] ?? 0) + row._count._all;
    }

    return apiSuccess({
      total: Object.values(statusCounts).reduce((a, b) => a + b, 0),
      statusCounts,
      subjects,
      chapters: chapters.map((c) => ({ subject: c.subject, chapter: c.chapter, count: c._count._all })),
      corrections: Object.fromEntries(corrections.map((c) => [c.status, c._count._all])),
      findingCategories: findings,
      usage: usage.map((u) => ({
        feature: u.feature,
        model: u.model,
        calls: u._count._all,
        inputTokens: u._sum.inputTokens ?? 0,
        outputTokens: u._sum.outputTokens ?? 0,
        durationMs: u._sum.durationMs ?? 0,
      })),
      failedCalls: usageOk,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
