import "server-only";
import { prisma } from "@/lib/db";
import type { SocialStudioContext } from "./auth";

export interface StudentGrowthSummary {
  studentId: string;
  displayName: string;
  studentIdCode: string;
  isAnonymized: boolean;
  consentApproved: boolean;
  batchName: string | null;
  testCount: number;
  firstTestName: string | null;
  firstTestScore: number | null;
  firstTestMaxMarks: number | null;
  latestTestName: string | null;
  latestTestScore: number | null;
  latestTestMaxMarks: number | null;
  scoreDifference: number | null;
  percentageChange: number | null;
  firstAccuracy: number | null;
  latestAccuracy: number | null;
  accuracyDelta: number | null;
  avgAccuracy: number | null;
  consistencyScore: number | null; // 100 - stdDev of percentage
  dppSubmissions: number;
  attendanceCount: number;
  practiceQuizzes: number;
  currentStreakDays: number;
  scoreProgression: {
    testId: string;
    testName: string;
    date: string;
    score: number;
    maxMarks: number;
    percentage: number;
    accuracy: number;
  }[];
  subjectProgress: {
    subject: string;
    firstAccuracy: number | null;
    latestAccuracy: number | null;
    delta: number | null;
  }[];
}

export interface StudentGrowthCategories {
  mostImproved: StudentGrowthSummary[];
  consistentPerformers: StudentGrowthSummary[];
  highestAccuracy: StudentGrowthSummary[];
  subjectSpecialists: { subject: string; leader: StudentGrowthSummary; avgAccuracy: number }[];
  mostActiveLearners: StudentGrowthSummary[];
  allStudents: StudentGrowthSummary[];
  rules: {
    mostImproved: string;
    consistentPerformers: string;
    highestAccuracy: string;
    mostActiveLearners: string;
  };
}

export async function getStudentGrowthAnalytics(
  ctx: SocialStudioContext,
  options?: { batchId?: string; studentId?: string; minTests?: number }
): Promise<StudentGrowthCategories> {
  const minTests = options?.minTests ?? 2;

  const consents = await prisma.studentRecognitionConsent.findMany();
  const consentMap = new Map(consents.map((c) => [c.studentId, c]));

  const students = await prisma.student.findMany({
    where: {
      status: "ACTIVE",
      ...(options?.studentId ? { id: options.studentId } : {}),
      ...(options?.batchId
        ? { batchEnrollments: { some: { batchId: options.batchId, status: "ACTIVE" } } }
        : !ctx.isAdmin && ctx.roleName === "TEACHER" && ctx.teacherBatchIds.length > 0
        ? { batchEnrollments: { some: { batchId: { in: ctx.teacherBatchIds }, status: "ACTIVE" } } }
        : {}),
    },
    select: {
      id: true,
      studentIdCode: true,
      currentStreakDays: true,
      user: { select: { name: true } },
      batchEnrollments: {
        where: { status: "ACTIVE" },
        select: { batch: { select: { name: true } } },
        take: 1,
      },
      attempts: {
        where: {
          testId: { not: null },
          status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
        },
        orderBy: { submittedAt: "asc" },
        select: {
          testId: true,
          score: true,
          submittedAt: true,
          startedAt: true,
          test: { select: { name: true, correctMarks: true, _count: { select: { sectionQuestions: true } } } },
          analysis: {
            select: {
              score: true,
              maxMarks: true,
              percentage: true,
              accuracy: true,
              subjectStats: true,
            },
          },
        },
      },
      liveClassAttendances: { select: { id: true } },
      classroomAttendances: { select: { id: true } },
    },
    take: 200,
  });

  // Also count DPP submissions per student
  const dppCounts = await prisma.attempt.groupBy({
    by: ["studentId"],
    where: {
      dppId: { not: null },
      status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
    },
    _count: { id: true },
  });
  const dppMap = new Map(dppCounts.map((d) => [d.studentId, d._count.id]));

  const summaries: StudentGrowthSummary[] = [];

  for (const st of students) {
    const consent = consentMap.get(st.id);
    const consentApproved = consent?.consentStatus === "APPROVED" && consent.allowName;
    const showName = ctx.canViewStudentNames || consentApproved;

    const progression = st.attempts
      .filter((a) => a.testId && (typeof a.score === "number" || a.analysis))
      .map((a) => {
        const maxM =
          a.analysis?.maxMarks ??
          (a.test ? a.test._count.sectionQuestions * a.test.correctMarks : 0);
        const sc = a.analysis?.score ?? a.score ?? 0;
        const pct = a.analysis?.percentage ?? (maxM > 0 ? (sc / maxM) * 100 : 0);
        return {
          testId: a.testId!,
          testName: a.test?.name ?? "Test",
          date: (a.submittedAt ?? a.startedAt).toISOString(),
          score: Number(sc.toFixed(2)),
          maxMarks: maxM,
          percentage: Number(pct.toFixed(1)),
          accuracy: Number((a.analysis?.accuracy ?? 0).toFixed(1)),
          subjectStats: a.analysis?.subjectStats,
        };
      });

    const first = progression[0];
    const latest = progression[progression.length - 1];

    const comparable =
      Boolean(first && latest && progression.length >= 2 && first.maxMarks === latest.maxMarks);

    const scoreDifference =
      comparable && first && latest
        ? Number((latest.score - first.score).toFixed(2))
        : null;

    const percentageChange =
      comparable && first && latest && first.score > 0
        ? Number((((latest.score - first.score) / first.score) * 100).toFixed(1))
        : null;

    const accuracyDelta =
      first && latest && progression.length >= 2
        ? Number((latest.accuracy - first.accuracy).toFixed(1))
        : null;

    const avgAccuracy =
      progression.length > 0
        ? Number(
            (progression.reduce((s, p) => s + p.accuracy, 0) / progression.length).toFixed(1)
          )
        : null;

    // Consistency: 100 - stdDev of percentage across tests (min 2 tests)
    let consistencyScore: number | null = null;
    if (progression.length >= 2) {
      const mean = progression.reduce((s, p) => s + p.percentage, 0) / progression.length;
      const variance =
        progression.reduce((s, p) => s + Math.pow(p.percentage - mean, 2), 0) /
        progression.length;
      const stdDev = Math.sqrt(variance);
      consistencyScore = Number(Math.max(0, 100 - stdDev).toFixed(1));
    }

    // Subject progress (first vs latest test)
    const subjectProgress: StudentGrowthSummary["subjectProgress"] = [];
    if (first && latest && Array.isArray(first.subjectStats) && Array.isArray(latest.subjectStats)) {
      const firstSubjMap = new Map<string, number>();
      for (const s of first.subjectStats as Array<Record<string, unknown>>) {
        if (typeof s.subject === "string" && typeof s.accuracy === "number") {
          firstSubjMap.set(s.subject, s.accuracy);
        }
      }
      for (const s of latest.subjectStats as Array<Record<string, unknown>>) {
        if (typeof s.subject === "string" && typeof s.accuracy === "number") {
          const fa = firstSubjMap.get(s.subject) ?? null;
          subjectProgress.push({
            subject: s.subject,
            firstAccuracy: fa,
            latestAccuracy: s.accuracy,
            delta: fa !== null ? Number((s.accuracy - fa).toFixed(1)) : null,
          });
        }
      }
    }

    summaries.push({
      studentId: st.id,
      displayName: showName ? st.user.name : `Learner ${st.studentIdCode}`,
      studentIdCode: st.studentIdCode,
      isAnonymized: !showName,
      consentApproved,
      batchName: st.batchEnrollments[0]?.batch.name ?? null,
      testCount: progression.length,
      firstTestName: first?.testName ?? null,
      firstTestScore: first?.score ?? null,
      firstTestMaxMarks: first?.maxMarks ?? null,
      latestTestName: latest?.testName ?? null,
      latestTestScore: latest?.score ?? null,
      latestTestMaxMarks: latest?.maxMarks ?? null,
      scoreDifference,
      percentageChange,
      firstAccuracy: first?.accuracy ?? null,
      latestAccuracy: latest?.accuracy ?? null,
      accuracyDelta,
      avgAccuracy,
      consistencyScore,
      dppSubmissions: dppMap.get(st.id) ?? 0,
      attendanceCount: st.liveClassAttendances.length + st.classroomAttendances.length,
      practiceQuizzes: 0,
      currentStreakDays: st.currentStreakDays,
      scoreProgression: progression.map(({ subjectStats: _s, ...rest }) => rest),
      subjectProgress,
    });
  }

  const eligible = summaries.filter((s) => s.testCount >= minTests);

  const mostImproved = [...eligible]
    .filter((s) => s.scoreDifference !== null && s.scoreDifference > 0)
    .sort((a, b) => (b.scoreDifference ?? 0) - (a.scoreDifference ?? 0))
    .slice(0, 10);

  const consistentPerformers = [...eligible]
    .filter((s) => s.consistencyScore !== null)
    .sort((a, b) => (b.consistencyScore ?? 0) - (a.consistencyScore ?? 0))
    .slice(0, 10);

  const highestAccuracy = [...eligible]
    .filter((s) => s.avgAccuracy !== null)
    .sort((a, b) => (b.avgAccuracy ?? 0) - (a.avgAccuracy ?? 0))
    .slice(0, 10);

  const mostActiveLearners = [...summaries]
    .sort(
      (a, b) =>
        b.testCount + b.dppSubmissions + b.attendanceCount -
        (a.testCount + a.dppSubmissions + a.attendanceCount)
    )
    .slice(0, 10);

  // Subject specialists across Physics, Chemistry, Biology
  const subjectSpecialists: StudentGrowthCategories["subjectSpecialists"] = [];
  for (const subj of ["Physics", "Chemistry", "Biology"]) {
    let best: StudentGrowthSummary | null = null;
    let bestAcc = -1;
    for (const s of eligible) {
      const sp = s.subjectProgress.find((p) => p.subject.toLowerCase() === subj.toLowerCase());
      if (sp && sp.latestAccuracy !== null && sp.latestAccuracy > bestAcc) {
        bestAcc = sp.latestAccuracy;
        best = s;
      }
    }
    if (best) {
      subjectSpecialists.push({ subject: subj, leader: best, avgAccuracy: bestAcc });
    }
  }

  return {
    mostImproved,
    consistentPerformers,
    highestAccuracy,
    subjectSpecialists,
    mostActiveLearners,
    allStudents: summaries.sort((a, b) => b.testCount - a.testCount),
    rules: {
      mostImproved: `Minimum ${minTests} comparable tests (identical max marks) with positive score delta`,
      consistentPerformers: `Minimum ${minTests} tests ranked by lowest score percentage standard deviation`,
      highestAccuracy: `Minimum ${minTests} tests ranked by mean accuracy percentage`,
      mostActiveLearners: "Ranked by combined test attempts, DPP submissions, and live attendance",
    },
  };
}
