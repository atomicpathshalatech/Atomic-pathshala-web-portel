import "server-only";
import { prisma } from "@/lib/db";
import type { SocialStudioContext } from "./auth";
import { getISTDateKey, resolveStudioDateRange } from "./date-filters";

export interface PlatformMilestone {
  id: string;
  title: string;
  metric: string;
  threshold: number;
  currentValue: number;
  reached: boolean;
  progressPct: number;
}

export interface PlatformGrowthData {
  period: "monthly" | "quarterly" | "yearly";
  totals: {
    registeredStudents: number;
    activeStudents: number;
    activeLearners30d: number;
    newEnrollments30d: number;
    testsConducted: number;
    testAttempts: number;
    dppSubmissions: number;
    questionsPracticed: number;
    questionBankSize: number;
    recordedLectures: number;
    liveClassesConducted: number;
    totalStudyResources: number;
    activeBatches: number;
    availableCourses: number;
    verifiedLearningHours: number | null;
  };
  milestones: PlatformMilestone[];
  trendSeries: { label: string; students: number; attempts: number }[];
  metricDefinitions: Record<string, string>;
}

export interface LearningActivityReportData {
  rangeLabel: string;
  lectureCompletions: number;
  verifiedWatchTimeSec: number | null;
  avgStudyTimePerActiveLearnerSec: number | null;
  liveAttendanceCount: number;
  dppParticipationCount: number;
  questionPracticeCount: number;
  testParticipationCount: number;
  activeStreakStudents: number;
  avgStreakDays: number | null;
  dailyActivitySeries: { date: string; tests: number; dpps: number; watches: number; attendance: number }[];
  mostActiveDays: { date: string; totalEvents: number }[];
  missingDataNotices: string[];
}

export async function getPlatformGrowthAnalytics(
  _ctx: SocialStudioContext,
  period: "monthly" | "quarterly" | "yearly" = "monthly"
): Promise<PlatformGrowthData> {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [
    registeredStudents,
    activeStudents,
    activeTestUsers,
    activeVideoUsers,
    newEnrollments30d,
    testsConducted,
    testAttempts,
    dppSubmissions,
    questionsPracticed,
    questionBankSize,
    recordedLectures,
    liveClassesConducted,
    totalStudyResources,
    activeBatches,
    availableCourses,
    watchAgg,
  ] = await Promise.all([
    prisma.student.count(),
    prisma.student.count({ where: { status: "ACTIVE" } }),
    prisma.attempt.findMany({
      where: { startedAt: { gte: thirtyDaysAgo } },
      distinct: ["studentId"],
      select: { studentId: true },
    }),
    prisma.videoWatch.findMany({
      where: { lastWatchedAt: { gte: thirtyDaysAgo } },
      distinct: ["studentId"],
      select: { studentId: true },
    }),
    prisma.batchEnrollment.count({
      where: { status: "ACTIVE", enrolledAt: { gte: thirtyDaysAgo } },
    }),
    prisma.test.count({ where: { archived: false, status: "PUBLISHED" } }),
    prisma.attempt.count({
      where: { testId: { not: null }, status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] } },
    }),
    prisma.attempt.count({
      where: { dppId: { not: null }, status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] } },
    }),
    prisma.quizAttempt.count(),
    prisma.question.count(),
    prisma.recordedLectureMedia.count({ where: { uploadStatus: "READY" } }),
    prisma.liveSession.count(),
    prisma.studyMaterial.count({ where: { isPublished: true } }),
    prisma.batch.count({ where: { status: "ACTIVE" } }),
    prisma.course.count({ where: { isPublished: true } }),
    prisma.videoWatch.aggregate({ _sum: { watchedSec: true } }),
  ]);

  const activeLearnerSet = new Set([
    ...activeTestUsers.map((a) => a.studentId),
    ...activeVideoUsers.map((v) => v.studentId),
  ]);

  const totalWatchSec = watchAgg._sum.watchedSec ?? 0;
  const verifiedLearningHours =
    totalWatchSec > 0 ? Number((totalWatchSec / 3600).toFixed(1)) : null;

  const milestones: PlatformMilestone[] = [
    {
      id: "m-100-students",
      title: "First 100 Students",
      metric: "Registered Students",
      threshold: 100,
      currentValue: registeredStudents,
      reached: registeredStudents >= 100,
      progressPct: Math.min(100, Math.round((registeredStudents / 100) * 100)),
    },
    {
      id: "m-500-students",
      title: "500 Students Milestone",
      metric: "Registered Students",
      threshold: 500,
      currentValue: registeredStudents,
      reached: registeredStudents >= 500,
      progressPct: Math.min(100, Math.round((registeredStudents / 500) * 100)),
    },
    {
      id: "m-1000-students",
      title: "1,000 Students Community",
      metric: "Registered Students",
      threshold: 1000,
      currentValue: registeredStudents,
      reached: registeredStudents >= 1000,
      progressPct: Math.min(100, Math.round((registeredStudents / 1000) * 100)),
    },
    {
      id: "m-10000-questions",
      title: "10,000+ Question Bank",
      metric: "Verified Questions",
      threshold: 10000,
      currentValue: questionBankSize,
      reached: questionBankSize >= 10000,
      progressPct: Math.min(100, Math.round((questionBankSize / 10000) * 100)),
    },
    {
      id: "m-100-tests",
      title: "100 Tests Conducted",
      metric: "Published Tests",
      threshold: 100,
      currentValue: testsConducted,
      reached: testsConducted >= 100,
      progressPct: Math.min(100, Math.round((testsConducted / 100) * 100)),
    },
    {
      id: "m-1000-dpp",
      title: "1,000 DPP Submissions",
      metric: "DPP Attempts",
      threshold: 1000,
      currentValue: dppSubmissions,
      reached: dppSubmissions >= 1000,
      progressPct: Math.min(100, Math.round((dppSubmissions / 1000) * 100)),
    },
  ];

  // Trend series over last 6 months / 4 quarters / 3 years
  const monthsBack = period === "yearly" ? 12 : period === "quarterly" ? 9 : 6;
  const startDate = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);

  const [studentsSince, attemptsSince] = await Promise.all([
    prisma.student.findMany({
      where: { createdAt: { gte: startDate } },
      select: { createdAt: true },
    }),
    prisma.attempt.findMany({
      where: {
        testId: { not: null },
        status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
        submittedAt: { gte: startDate },
      },
      select: { submittedAt: true },
    }),
  ]);

  const bucketMap = new Map<string, { students: number; attempts: number }>();
  const toBucket = (d: Date) => {
    if (period === "quarterly") {
      const q = Math.floor(d.getMonth() / 3) + 1;
      return `${d.getFullYear()} Q${q}`;
    }
    if (period === "yearly") return `${d.getFullYear()}`;
    return d.toISOString().slice(0, 7);
  };

  for (const s of studentsSince) {
    const k = toBucket(s.createdAt);
    const entry = bucketMap.get(k) ?? { students: 0, attempts: 0 };
    entry.students += 1;
    bucketMap.set(k, entry);
  }
  for (const a of attemptsSince) {
    if (!a.submittedAt) continue;
    const k = toBucket(a.submittedAt);
    const entry = bucketMap.get(k) ?? { students: 0, attempts: 0 };
    entry.attempts += 1;
    bucketMap.set(k, entry);
  }

  const trendSeries = Array.from(bucketMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([label, v]) => ({ label, students: v.students, attempts: v.attempts }));

  return {
    period,
    totals: {
      registeredStudents,
      activeStudents,
      activeLearners30d: activeLearnerSet.size,
      newEnrollments30d,
      testsConducted,
      testAttempts,
      dppSubmissions,
      questionsPracticed,
      questionBankSize,
      recordedLectures,
      liveClassesConducted,
      totalStudyResources,
      activeBatches,
      availableCourses,
      verifiedLearningHours,
    },
    milestones,
    trendSeries,
    metricDefinitions: {
      registeredStudents: "Total student accounts created on Atomic Pathshala.",
      activeStudents: "Student accounts with status = ACTIVE.",
      activeLearners30d: "Unique students who submitted a test/DPP or recorded video watch in the last 30 days.",
      verifiedLearningHours: "Sum of actual tracked playback seconds from VideoWatch divided by 3600 (never estimated from video duration).",
    },
  };
}

export async function getLearningActivityReport(
  _ctx: SocialStudioContext,
  options?: { preset?: string; from?: string; to?: string; batchId?: string }
): Promise<LearningActivityReportData> {
  const range = resolveStudioDateRange(options?.preset ?? "30d", options?.from, options?.to);
  const studentFilter = options?.batchId
    ? { batchEnrollments: { some: { batchId: options.batchId, status: "ACTIVE" as const } } }
    : undefined;

  const [
    lectureCompletions,
    watches,
    liveAttendances,
    classroomAttendances,
    dppAttempts,
    testAttempts,
    quizAttemptsCount,
    streakStudents,
  ] = await Promise.all([
    prisma.lectureProgress.count({
      where: {
        completedAt: { gte: range.start, lte: range.end },
        ...(studentFilter ? { student: studentFilter } : {}),
      },
    }),
    prisma.videoWatch.findMany({
      where: {
        lastWatchedAt: { gte: range.start, lte: range.end },
        ...(studentFilter ? { student: studentFilter } : {}),
      },
      select: { studentId: true, watchedSec: true, lastWatchedAt: true },
    }),
    prisma.liveClassAttendance.findMany({
      where: {
        joinedAt: { gte: range.start, lte: range.end },
        ...(studentFilter ? { student: studentFilter } : {}),
      },
      select: { studentId: true, joinedAt: true },
    }),
    prisma.classroomAttendance.findMany({
      where: {
        joinedAt: { gte: range.start, lte: range.end },
        ...(studentFilter ? { student: studentFilter } : {}),
      },
      select: { studentId: true, joinedAt: true },
    }),
    prisma.attempt.findMany({
      where: {
        dppId: { not: null },
        status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
        submittedAt: { gte: range.start, lte: range.end },
        ...(studentFilter ? { student: studentFilter } : {}),
      },
      select: { studentId: true, submittedAt: true },
    }),
    prisma.attempt.findMany({
      where: {
        testId: { not: null },
        status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
        submittedAt: { gte: range.start, lte: range.end },
        ...(studentFilter ? { student: studentFilter } : {}),
      },
      select: { studentId: true, submittedAt: true },
    }),
    prisma.quizAttempt.count({
      where: { createdAt: { gte: range.start, lte: range.end } },
    }),
    prisma.student.findMany({
      where: { currentStreakDays: { gt: 0 }, ...(studentFilter ?? {}) },
      select: { currentStreakDays: true },
    }),
  ]);

  const totalWatchSec = watches.reduce((s, w) => s + (w.watchedSec || 0), 0);
  const uniqueWatchers = new Set(watches.map((w) => w.studentId)).size;

  const missingDataNotices: string[] = [];
  if (totalWatchSec === 0) {
    missingDataNotices.push(
      "Verified playback watch-time has no recorded seconds in this period (not estimated from video duration)."
    );
  }
  if (quizAttemptsCount === 0) {
    missingDataNotices.push("No standalone Question Practice Zone attempts recorded in this range.");
  }

  const dailyMap = new Map<
    string,
    { tests: number; dpps: number; watches: number; attendance: number }
  >();
  const ensure = (key: string) => {
    if (!dailyMap.has(key)) {
      dailyMap.set(key, { tests: 0, dpps: 0, watches: 0, attendance: 0 });
    }
    return dailyMap.get(key)!;
  };

  for (const t of testAttempts) {
    if (t.submittedAt) ensure(getISTDateKey(t.submittedAt)).tests += 1;
  }
  for (const d of dppAttempts) {
    if (d.submittedAt) ensure(getISTDateKey(d.submittedAt)).dpps += 1;
  }
  for (const w of watches) {
    ensure(getISTDateKey(w.lastWatchedAt)).watches += 1;
  }
  for (const l of [...liveAttendances, ...classroomAttendances]) {
    ensure(getISTDateKey(l.joinedAt)).attendance += 1;
  }

  const dailyActivitySeries = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, v]) => ({ date, ...v }));

  const mostActiveDays = dailyActivitySeries
    .map((d) => ({
      date: d.date,
      totalEvents: d.tests + d.dpps + d.watches + d.attendance,
    }))
    .sort((a, b) => b.totalEvents - a.totalEvents)
    .slice(0, 5);

  const avgStreakDays =
    streakStudents.length > 0
      ? Number(
          (
            streakStudents.reduce((s, st) => s + st.currentStreakDays, 0) /
            streakStudents.length
          ).toFixed(1)
        )
      : null;

  return {
    rangeLabel: range.label,
    lectureCompletions,
    verifiedWatchTimeSec: totalWatchSec > 0 ? totalWatchSec : null,
    avgStudyTimePerActiveLearnerSec:
      totalWatchSec > 0 && uniqueWatchers > 0 ? Math.round(totalWatchSec / uniqueWatchers) : null,
    liveAttendanceCount: liveAttendances.length + classroomAttendances.length,
    dppParticipationCount: dppAttempts.length,
    questionPracticeCount: quizAttemptsCount,
    testParticipationCount: testAttempts.length,
    activeStreakStudents: streakStudents.length,
    avgStreakDays,
    dailyActivitySeries,
    mostActiveDays,
    missingDataNotices,
  };
}
