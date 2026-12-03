import "server-only";
import { prisma } from "@/lib/db";
import type { SocialStudioContext } from "./auth";

export type TopperTemplateType =
  | "TEST_TOPPER"
  | "TOP_3_RANK_HOLDERS"
  | "TOP_10_LEADERBOARD"
  | "SUBJECT_TOPPER"
  | "HIGHEST_ACCURACY"
  | "MOST_IMPROVED"
  | "WEEKLY_ACHIEVER"
  | "MONTHLY_ACHIEVER"
  | "CONSISTENT_PERFORMER"
  | "PERFECT_SCORE";

export interface TopperCandidate {
  studentId: string;
  studentIdCode: string;
  realName: string | null; // null if caller lacks STUDENT_READ_ANY
  displayName: string;
  photoUrl: string | null;
  rank: number | null;
  score: number;
  maxMarks: number;
  accuracy: number | null;
  testName: string;
  testDate: string;
  batchName: string | null;
  subject?: string;
  consentStatus: "PENDING" | "APPROVED" | "REVOKED";
  allowName: boolean;
  allowPhoto: boolean;
  allowScore: boolean;
}

export async function getTopperCandidates(
  ctx: SocialStudioContext,
  options?: { testId?: string; templateType?: TopperTemplateType }
): Promise<{
  candidates: TopperCandidate[];
  tests: { id: string; name: string }[];
}> {
  const [tests, consents] = await Promise.all([
    prisma.test.findMany({
      where: { archived: false, attempts: { some: { status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] } } } },
      select: { id: true, name: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.studentRecognitionConsent.findMany(),
  ]);

  const consentMap = new Map(consents.map((c) => [c.studentId, c]));
  const targetTestId = options?.testId || tests[0]?.id;

  if (!targetTestId) {
    return { candidates: [], tests };
  }

  const attempts = await prisma.attempt.findMany({
    where: {
      testId: targetTestId,
      status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
      score: { not: null },
    },
    orderBy: [{ score: "desc" }],
    take: 30,
    include: {
      test: {
        select: {
          name: true,
          openTime: true,
          createdAt: true,
          correctMarks: true,
          _count: { select: { sectionQuestions: true } },
        },
      },
      student: {
        select: {
          id: true,
          studentIdCode: true,
          user: { select: { name: true, photoUrl: true } },
          batchEnrollments: {
            where: { status: "ACTIVE" },
            select: { batch: { select: { name: true } } },
            take: 1,
          },
        },
      },
      analysis: {
        select: {
          accuracy: true,
          maxMarks: true,
          subjectStats: true,
        },
      },
    },
  });

  const candidates: TopperCandidate[] = attempts.map((att, idx) => {
    const c = consentMap.get(att.studentId);
    const consentStatus = (c?.consentStatus as TopperCandidate["consentStatus"]) ?? "PENDING";
    const allowName = c?.allowName ?? false;
    const allowPhoto = c?.allowPhoto ?? false;
    const allowScore = c?.allowScore ?? false;

    const maxMarks =
      att.analysis?.maxMarks ??
      (att.test ? att.test._count.sectionQuestions * att.test.correctMarks : 0);

    return {
      studentId: att.studentId,
      studentIdCode: att.student.studentIdCode,
      realName: ctx.canViewStudentNames ? att.student.user.name : null,
      displayName:
        consentStatus === "APPROVED" && allowName
          ? att.student.user.name
          : `Rank #${att.rank ?? idx + 1} (${att.student.studentIdCode})`,
      photoUrl: consentStatus === "APPROVED" && allowPhoto ? att.student.user.photoUrl : null,
      rank: att.rank ?? idx + 1,
      score: Number((att.score ?? 0).toFixed(2)),
      maxMarks,
      accuracy:
        typeof att.analysis?.accuracy === "number"
          ? Number(att.analysis.accuracy.toFixed(1))
          : null,
      testName: att.test?.name ?? "Test",
      testDate: (att.test?.openTime ?? att.test?.createdAt ?? new Date()).toISOString(),
      batchName: att.student.batchEnrollments[0]?.batch.name ?? null,
      consentStatus,
      allowName,
      allowPhoto,
      allowScore,
    };
  });

  if (options?.templateType === "HIGHEST_ACCURACY") {
    candidates.sort((a, b) => (b.accuracy ?? -1) - (a.accuracy ?? -1));
  } else if (options?.templateType === "PERFECT_SCORE") {
    return {
      candidates: candidates.filter((c) => c.maxMarks > 0 && c.score >= c.maxMarks),
      tests,
    };
  }

  return { candidates, tests };
}
