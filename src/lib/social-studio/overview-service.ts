import "server-only";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import type { SocialStudioContext } from "./auth";
import { getISTDateKey, resolveStudioDateRange } from "./date-filters";
import type { StudioFilterParams } from "./types";

export interface OverviewAnalyticsResult {
  range: { preset: string; label: string; start: string; end: string };
  filterOptions: {
    batches: { id: string; name: string }[];
    courses: { id: string; title: string }[];
    subjects: string[];
    classes: string[];
    categories: string[];
  };
  studentGrowth: {
    totalRegistered: number;
    totalActive: number;
    newRegistrationsInRange: number;
    monthlyRegistrations: number;
    weeklyRegistrations: number;
    dailyRegistrationsToday: number;
    activeLearnersInRange: number;
    paidStudents: number;
    freeStudents: number;
    enrollmentConversionRate: number | null;
    retentionRate: number | null;
    classDistribution: { label: string; count: number }[];
    batchDistribution: { batchId: string; name: string; count: number }[];
    courseDistribution: { courseId: string; title: string; count: number }[];
    dailyRegistrationSeries: { date: string; count: number }[];
    monthlyGrowthSeries: { month: string; count: number }[];
    activeVsInactive: { active: number; inactive: number };
  };
  academicPerformance: {
    totalTestsConducted: number;
    totalTestAttempts: number;
    uniqueStudentsAppearing: number;
    averageTestScore: number | null;
    highestScore: number | null;
    averageAccuracy: number | null;
    averageCompletionRate: number | null;
    subjectPerformance: {
      subject: string;
      avgAccuracy: number | null;
      avgScore: number | null;
      attempts: number;
    }[];
    scoreDistribution: { bucket: string; count: number }[];
  };
  learningActivity: {
    totalLecturesUploaded: number;
    totalRecordedLectures: number;
    totalLiveLectures: number;
    totalLectureViews: number | null;
    totalLearningTimeSec: number | null;
    averageLectureCompletion: number | null;
    dppsCreated: number;
    dppSubmissions: number;
    questionPracticeAttempts: number;
    totalQuestionsPracticed: number;
    attendanceCount: number;
    attendancePercentage: number | null;
  };
  platformContent: {
    totalQuestions: number;
    hindiQuestions: number;
    englishQuestions: number;
    bilingualQuestions: number;
    subjectQuestionDistribution: { subject: string; count: number }[];
    topChapterQuestionDistribution: { chapter: string; subject: string; count: number }[];
    totalStudyMaterials: number;
    totalTests: number;
    totalDpps: number;
    availableRecordedLectures: number;
  };
  business: {
    authorized: boolean;
    totalPaidEnrollments: number | null;
    totalActiveSubscriptions: number | null;
    revenueCollectedInRange: number | null;
    pendingPaymentsCount: number | null;
    pendingPaymentsAmount: number | null;
    courseSales: { name: string; orders: number; revenue: number }[];
    couponUsageCount: number | null;
    paymentSuccessRate: number | null;
  };
}

export async function getOverviewAnalytics(
  ctx: SocialStudioContext,
  filters: StudioFilterParams
): Promise<OverviewAnalyticsResult> {
  const range = resolveStudioDateRange(filters.preset, filters.from, filters.to);
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // Scope teacher to their assigned batches if not admin
  const teacherScopedBatchIds =
    !ctx.isAdmin && ctx.roleName === "TEACHER" && ctx.teacherBatchIds.length > 0
      ? ctx.teacherBatchIds
      : undefined;

  const effectiveBatchId = filters.batchId || undefined;

  const studentWhere: Prisma.StudentWhereInput = {
    ...(filters.studentClass ? { class: filters.studentClass } : {}),
    ...(filters.category ? { targetExam: filters.category } : {}),
    ...(effectiveBatchId
      ? { batchEnrollments: { some: { batchId: effectiveBatchId, status: "ACTIVE" } } }
      : filters.courseId
      ? { batchEnrollments: { some: { batch: { courseId: filters.courseId }, status: "ACTIVE" } } }
      : teacherScopedBatchIds
      ? { batchEnrollments: { some: { batchId: { in: teacherScopedBatchIds }, status: "ACTIVE" } } }
      : {}),
  };

  // Filter options
  const [allBatches, allCourses, distinctClasses, distinctExams] = await Promise.all([
    prisma.batch.findMany({
      where: teacherScopedBatchIds ? { id: { in: teacherScopedBatchIds } } : undefined,
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 100,
    }),
    prisma.course.findMany({
      select: { id: true, title: true },
      orderBy: { title: "asc" },
      take: 50,
    }),
    prisma.student.findMany({
      distinct: ["class"],
      select: { class: true },
      take: 30,
    }),
    prisma.student.findMany({
      distinct: ["targetExam"],
      select: { targetExam: true },
      take: 30,
    }),
  ]);

  // 1. STUDENT GROWTH
  const [
    totalRegistered,
    totalActive,
    studentsInRange,
    monthlyRegistrations,
    weeklyRegistrations,
    dailyRegistrationsToday,
    paidBatchStudents,
    activeSubStudents,
    classCountsRaw,
    enrollmentsWithBatch,
    allStudentCreatedDates,
  ] = await Promise.all([
    prisma.student.count({ where: studentWhere }),
    prisma.student.count({ where: { ...studentWhere, status: "ACTIVE" } }),
    prisma.student.count({
      where: { ...studentWhere, createdAt: { gte: range.start, lte: range.end } },
    }),
    prisma.student.count({ where: { ...studentWhere, createdAt: { gte: thirtyDaysAgo } } }),
    prisma.student.count({ where: { ...studentWhere, createdAt: { gte: sevenDaysAgo } } }),
    prisma.student.count({ where: { ...studentWhere, createdAt: { gte: oneDayAgo } } }),
    prisma.batchEnrollment.findMany({
      where: { status: "ACTIVE", orderId: { not: null }, student: studentWhere },
      distinct: ["studentId"],
      select: { studentId: true },
    }),
    prisma.subscription.findMany({
      where: { status: "ACTIVE", student: studentWhere },
      select: { studentId: true },
    }),
    prisma.student.groupBy({
      by: ["class"],
      where: studentWhere,
      _count: { id: true },
    }),
    prisma.batchEnrollment.findMany({
      where: {
        status: "ACTIVE",
        student: studentWhere,
        ...(effectiveBatchId ? { batchId: effectiveBatchId } : {}),
        ...(teacherScopedBatchIds ? { batchId: { in: teacherScopedBatchIds } } : {}),
      },
      select: {
        batchId: true,
        batch: { select: { name: true, courseId: true, course: { select: { title: true } } } },
      },
    }),
    prisma.student.findMany({
      where: { ...studentWhere, createdAt: { gte: range.start, lte: range.end } },
      select: { createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const paidStudentSet = new Set<string>([
    ...paidBatchStudents.map((s) => s.studentId),
    ...activeSubStudents.map((s) => s.studentId),
  ]);
  const paidStudents = paidStudentSet.size;
  const freeStudents = Math.max(0, totalRegistered - paidStudents);
  const enrollmentConversionRate =
    totalRegistered > 0 ? Number(((paidStudents / totalRegistered) * 100).toFixed(1)) : null;

  // Daily registration series
  const dailyRegMap = new Map<string, number>();
  for (const s of allStudentCreatedDates) {
    const key = getISTDateKey(s.createdAt);
    dailyRegMap.set(key, (dailyRegMap.get(key) ?? 0) + 1);
  }
  const dailyRegistrationSeries = Array.from(dailyRegMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  // Monthly growth series (last 6 months of registrations)
  const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
  const sixMonthStudents = await prisma.student.findMany({
    where: { ...studentWhere, createdAt: { gte: sixMonthsAgo } },
    select: { createdAt: true },
  });
  const monthlyMap = new Map<string, number>();
  for (const s of sixMonthStudents) {
    const monthKey = s.createdAt.toISOString().slice(0, 7);
    monthlyMap.set(monthKey, (monthlyMap.get(monthKey) ?? 0) + 1);
  }
  const monthlyGrowthSeries = Array.from(monthlyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, count]) => ({ month, count }));

  // Batch & Course distributions
  const batchDistMap = new Map<string, { name: string; count: number }>();
  const courseDistMap = new Map<string, { title: string; count: number }>();
  for (const enr of enrollmentsWithBatch) {
    const bEntry = batchDistMap.get(enr.batchId) ?? { name: enr.batch.name, count: 0 };
    bEntry.count += 1;
    batchDistMap.set(enr.batchId, bEntry);

    if (enr.batch.courseId && enr.batch.course) {
      const cEntry = courseDistMap.get(enr.batch.courseId) ?? {
        title: enr.batch.course.title,
        count: 0,
      };
      cEntry.count += 1;
      courseDistMap.set(enr.batch.courseId, cEntry);
    }
  }

  // 2. ACADEMIC PERFORMANCE & ACTIVE LEARNERS
  const attemptWhere: Prisma.AttemptWhereInput = {
    testId: { not: null },
    startedAt: { gte: range.start, lte: range.end },
    student: studentWhere,
  };

  const [
    totalTestsConducted,
    allAttemptsInRange,
    submittedAnalyses,
    activeTestStudentIds,
    activeVideoStudentIds,
    activeAttendanceStudentIds,
  ] = await Promise.all([
    prisma.test.count({
      where: {
        archived: false,
        status: "PUBLISHED",
      },
    }),
    prisma.attempt.findMany({
      where: attemptWhere,
      select: {
        id: true,
        studentId: true,
        status: true,
        score: true,
      },
    }),
    prisma.testAttemptAnalysis.findMany({
      where: {
        createdAt: { gte: range.start, lte: range.end },
        student: studentWhere,
      },
      select: {
        score: true,
        maxMarks: true,
        percentage: true,
        accuracy: true,
        subjectStats: true,
      },
    }),
    prisma.attempt.findMany({
      where: { startedAt: { gte: range.start, lte: range.end }, student: studentWhere },
      distinct: ["studentId"],
      select: { studentId: true },
    }),
    prisma.videoWatch.findMany({
      where: { lastWatchedAt: { gte: range.start, lte: range.end }, student: studentWhere },
      distinct: ["studentId"],
      select: { studentId: true },
    }),
    prisma.liveClassAttendance.findMany({
      where: { joinedAt: { gte: range.start, lte: range.end }, student: studentWhere },
      distinct: ["studentId"],
      select: { studentId: true },
    }),
  ]);

  const activeLearnerSet = new Set<string>([
    ...activeTestStudentIds.map((a) => a.studentId),
    ...activeVideoStudentIds.map((v) => v.studentId),
    ...activeAttendanceStudentIds.map((l) => l.studentId),
  ]);
  const activeLearnersInRange = activeLearnerSet.size;
  const retentionRate =
    totalActive > 0 ? Number(((activeLearnersInRange / totalActive) * 100).toFixed(1)) : null;

  const submittedAttempts = allAttemptsInRange.filter(
    (a) => a.status === "SUBMITTED" || a.status === "AUTO_SUBMITTED"
  );
  const uniqueTestStudents = new Set(submittedAttempts.map((a) => a.studentId)).size;
  const scoredAttempts = submittedAttempts.filter((a) => typeof a.score === "number");
  const averageTestScore =
    scoredAttempts.length > 0
      ? Number(
          (
            scoredAttempts.reduce((sum, a) => sum + (a.score ?? 0), 0) / scoredAttempts.length
          ).toFixed(2)
        )
      : null;
  const highestScore =
    scoredAttempts.length > 0
      ? Math.max(...scoredAttempts.map((a) => a.score ?? 0))
      : null;

  const averageAccuracy =
    submittedAnalyses.length > 0
      ? Number(
          (
            submittedAnalyses.reduce((sum, a) => sum + a.accuracy, 0) / submittedAnalyses.length
          ).toFixed(1)
        )
      : null;

  const averageCompletionRate =
    allAttemptsInRange.length > 0
      ? Number(((submittedAttempts.length / allAttemptsInRange.length) * 100).toFixed(1))
      : null;

  // Subject performance from TestAttemptAnalysis.subjectStats
  const subjAgg = new Map<
    string,
    { accSum: number; scoreSum: number; count: number }
  >();
  const scoreBuckets = new Map<string, number>([
    ["0-25%", 0],
    ["25-50%", 0],
    ["50-75%", 0],
    ["75-100%", 0],
  ]);

  for (const analysis of submittedAnalyses) {
    const pct = analysis.percentage;
    if (pct < 25) scoreBuckets.set("0-25%", (scoreBuckets.get("0-25%") ?? 0) + 1);
    else if (pct < 50) scoreBuckets.set("25-50%", (scoreBuckets.get("25-50%") ?? 0) + 1);
    else if (pct < 75) scoreBuckets.set("50-75%", (scoreBuckets.get("50-75%") ?? 0) + 1);
    else scoreBuckets.set("75-100%", (scoreBuckets.get("75-100%") ?? 0) + 1);

    if (Array.isArray(analysis.subjectStats)) {
      for (const raw of analysis.subjectStats as Array<Record<string, unknown>>) {
        const subj = typeof raw.subject === "string" ? raw.subject : null;
        if (!subj) continue;
        if (filters.subject && subj.toLowerCase() !== filters.subject.toLowerCase()) continue;
        const acc = typeof raw.accuracy === "number" ? raw.accuracy : null;
        const sc = typeof raw.score === "number" ? raw.score : null;
        const entry = subjAgg.get(subj) ?? { accSum: 0, scoreSum: 0, count: 0 };
        if (acc !== null) entry.accSum += acc;
        if (sc !== null) entry.scoreSum += sc;
        entry.count += 1;
        subjAgg.set(subj, entry);
      }
    }
  }

  const subjectPerformance = Array.from(subjAgg.entries()).map(([subject, val]) => ({
    subject,
    avgAccuracy: val.count > 0 ? Number((val.accSum / val.count).toFixed(1)) : null,
    avgScore: val.count > 0 ? Number((val.scoreSum / val.count).toFixed(1)) : null,
    attempts: val.count,
  }));

  // 3. LEARNING ACTIVITY
  const [
    totalLecturesUploaded,
    totalRecordedLectures,
    totalLiveLectures,
    videoWatchAgg,
    lectureCompletionsCount,
    dppsCreated,
    dppSubmissions,
    quizAttemptsCount,
    liveAttendancesCount,
    classroomAttendancesCount,
  ] = await Promise.all([
    prisma.lecture.count({ where: { isDeleted: false } }),
    prisma.recordedLectureMedia.count({ where: { uploadStatus: "READY" } }),
    prisma.liveSession.count(),
    prisma.videoWatch.aggregate({
      where: { lastWatchedAt: { gte: range.start, lte: range.end }, student: studentWhere },
      _sum: { watchedSec: true },
      _count: { id: true },
    }),
    prisma.lectureProgress.count({
      where: { completedAt: { gte: range.start, lte: range.end }, student: studentWhere },
    }),
    prisma.dpp.count(),
    prisma.attempt.count({
      where: {
        dppId: { not: null },
        status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
        submittedAt: { gte: range.start, lte: range.end },
        student: studentWhere,
      },
    }),
    prisma.quizAttempt.count({
      where: { createdAt: { gte: range.start, lte: range.end } },
    }),
    prisma.liveClassAttendance.count({
      where: { joinedAt: { gte: range.start, lte: range.end }, student: studentWhere },
    }),
    prisma.classroomAttendance.count({
      where: { joinedAt: { gte: range.start, lte: range.end }, student: studentWhere },
    }),
  ]);

  const totalLectureViews = videoWatchAgg._count.id > 0 ? videoWatchAgg._count.id : null;
  const totalLearningTimeSec =
    videoWatchAgg._sum.watchedSec && videoWatchAgg._sum.watchedSec > 0
      ? videoWatchAgg._sum.watchedSec
      : null;
  const averageLectureCompletion =
    totalLectureViews && totalLectureViews > 0
      ? Number(Math.min(100, (lectureCompletionsCount / totalLectureViews) * 100).toFixed(1))
      : null;

  const attendanceCount = liveAttendancesCount + classroomAttendancesCount;
  const attendancePercentage =
    totalActive > 0 && attendanceCount > 0
      ? Number(Math.min(100, (activeAttendanceStudentIds.length / totalActive) * 100).toFixed(1))
      : null;

  // 4. PLATFORM CONTENT
  const [
    totalQuestions,
    questionsWithTranslations,
    subjectQuestionsRaw,
    totalStudyMaterials,
    totalTestsAll,
    totalDppsAll,
  ] = await Promise.all([
    prisma.question.count({
      where: filters.subject ? { subject: filters.subject } : undefined,
    }),
    prisma.question.findMany({
      where: filters.subject ? { subject: filters.subject } : undefined,
      select: {
        translations: { select: { language: true } },
      },
    }),
    prisma.question.groupBy({
      by: ["subject"],
      _count: { id: true },
    }),
    prisma.studyMaterial.count({
      where: filters.subject ? { subject: filters.subject } : undefined,
    }),
    prisma.test.count({ where: { archived: false } }),
    prisma.dpp.count(),
  ]);

  let hindiQuestions = 0;
  let englishQuestions = 0;
  let bilingualQuestions = 0;
  for (const q of questionsWithTranslations) {
    const langs = new Set(q.translations.map((t) => t.language.toUpperCase()));
    const hasEn = langs.has("EN") || langs.has("ENGLISH");
    const hasHi = langs.has("HI") || langs.has("HINDI");
    if (hasEn && hasHi) bilingualQuestions += 1;
    else if (hasHi) hindiQuestions += 1;
    else if (hasEn) englishQuestions += 1;
  }

  const chapterQuestionsRaw = await prisma.question.groupBy({
    by: ["subject", "chapter"],
    where: {
      chapter: { not: null },
      ...(filters.subject ? { subject: filters.subject } : {}),
    },
    _count: { id: true },
    orderBy: { _count: { id: "desc" } },
    take: 10,
  });

  // 5. BUSINESS & ENROLLMENT (strictly RBAC gated)
  let business: OverviewAnalyticsResult["business"] = {
    authorized: false,
    totalPaidEnrollments: null,
    totalActiveSubscriptions: null,
    revenueCollectedInRange: null,
    pendingPaymentsCount: null,
    pendingPaymentsAmount: null,
    courseSales: [],
    couponUsageCount: null,
    paymentSuccessRate: null,
  };

  if (ctx.canViewFinance) {
    const [
      paidEnrollmentsCount,
      activeSubscriptionsCount,
      batchOrdersInRange,
      subPaymentsInRange,
      couponUsageCount,
    ] = await Promise.all([
      prisma.batchEnrollment.count({ where: { status: "ACTIVE", orderId: { not: null } } }),
      prisma.subscription.count({ where: { status: "ACTIVE" } }),
      prisma.batchOrder.findMany({
        where: { createdAt: { gte: range.start, lte: range.end } },
        select: {
          amount: true,
          status: true,
          batch: { select: { name: true, course: { select: { title: true } } } },
        },
      }),
      prisma.subscriptionPayment.findMany({
        where: { createdAt: { gte: range.start, lte: range.end } },
        select: { amount: true, status: true },
      }),
      prisma.couponUsage.count({
        where: { usedAt: { gte: range.start, lte: range.end } },
      }),
    ]);

    const successBatchOrders = batchOrdersInRange.filter((o) => o.status === "SUCCESS");
    const pendingBatchOrders = batchOrdersInRange.filter((o) => o.status === "PENDING");
    const successSubPayments = subPaymentsInRange.filter((p) => p.status === "SUCCESS");
    const pendingSubPayments = subPaymentsInRange.filter((p) => p.status === "PENDING");

    const revenueCollectedInRange = Number(
      (
        successBatchOrders.reduce((s, o) => s + o.amount, 0) +
        successSubPayments.reduce((s, p) => s + p.amount, 0)
      ).toFixed(2)
    );
    const pendingPaymentsCount = pendingBatchOrders.length + pendingSubPayments.length;
    const pendingPaymentsAmount = Number(
      (
        pendingBatchOrders.reduce((s, o) => s + o.amount, 0) +
        pendingSubPayments.reduce((s, p) => s + p.amount, 0)
      ).toFixed(2)
    );

    const totalAttemptsPayment = batchOrdersInRange.length + subPaymentsInRange.length;
    const successCountPayment = successBatchOrders.length + successSubPayments.length;
    const paymentSuccessRate =
      totalAttemptsPayment > 0
        ? Number(((successCountPayment / totalAttemptsPayment) * 100).toFixed(1))
        : null;

    const courseSalesMap = new Map<string, { orders: number; revenue: number }>();
    for (const o of successBatchOrders) {
      const label = o.batch.course?.title ?? o.batch.name;
      const entry = courseSalesMap.get(label) ?? { orders: 0, revenue: 0 };
      entry.orders += 1;
      entry.revenue += o.amount;
      courseSalesMap.set(label, entry);
    }

    business = {
      authorized: true,
      totalPaidEnrollments: paidEnrollmentsCount,
      totalActiveSubscriptions: activeSubscriptionsCount,
      revenueCollectedInRange,
      pendingPaymentsCount,
      pendingPaymentsAmount,
      courseSales: Array.from(courseSalesMap.entries()).map(([name, val]) => ({
        name,
        orders: val.orders,
        revenue: Number(val.revenue.toFixed(2)),
      })),
      couponUsageCount,
      paymentSuccessRate,
    };
  }

  return {
    range: {
      preset: range.preset,
      label: range.label,
      start: range.start.toISOString(),
      end: range.end.toISOString(),
    },
    filterOptions: {
      batches: allBatches,
      courses: allCourses,
      subjects: subjectQuestionsRaw.map((s) => s.subject).filter(Boolean),
      classes: distinctClasses.map((c) => c.class).filter(Boolean),
      categories: distinctExams.map((e) => e.targetExam).filter(Boolean),
    },
    studentGrowth: {
      totalRegistered,
      totalActive,
      newRegistrationsInRange: studentsInRange,
      monthlyRegistrations,
      weeklyRegistrations,
      dailyRegistrationsToday,
      activeLearnersInRange,
      paidStudents,
      freeStudents,
      enrollmentConversionRate,
      retentionRate,
      classDistribution: classCountsRaw.map((c) => ({
        label: c.class || "Unspecified",
        count: c._count.id,
      })),
      batchDistribution: Array.from(batchDistMap.entries())
        .map(([batchId, v]) => ({ batchId, name: v.name, count: v.count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8),
      courseDistribution: Array.from(courseDistMap.entries())
        .map(([courseId, v]) => ({ courseId, title: v.title, count: v.count }))
        .sort((a, b) => b.count - a.count),
      dailyRegistrationSeries,
      monthlyGrowthSeries,
      activeVsInactive: {
        active: activeLearnersInRange,
        inactive: Math.max(0, totalRegistered - activeLearnersInRange),
      },
    },
    academicPerformance: {
      totalTestsConducted,
      totalTestAttempts: allAttemptsInRange.length,
      uniqueStudentsAppearing: uniqueTestStudents,
      averageTestScore,
      highestScore,
      averageAccuracy,
      averageCompletionRate,
      subjectPerformance,
      scoreDistribution: Array.from(scoreBuckets.entries()).map(([bucket, count]) => ({
        bucket,
        count,
      })),
    },
    learningActivity: {
      totalLecturesUploaded,
      totalRecordedLectures,
      totalLiveLectures,
      totalLectureViews,
      totalLearningTimeSec,
      averageLectureCompletion,
      dppsCreated,
      dppSubmissions,
      questionPracticeAttempts: quizAttemptsCount,
      totalQuestionsPracticed: quizAttemptsCount,
      attendanceCount,
      attendancePercentage,
    },
    platformContent: {
      totalQuestions,
      hindiQuestions,
      englishQuestions,
      bilingualQuestions,
      subjectQuestionDistribution: subjectQuestionsRaw.map((s) => ({
        subject: s.subject,
        count: s._count.id,
      })),
      topChapterQuestionDistribution: chapterQuestionsRaw.map((c) => ({
        chapter: c.chapter ?? "General",
        subject: c.subject,
        count: c._count.id,
      })),
      totalStudyMaterials,
      totalTests: totalTestsAll,
      totalDpps: totalDppsAll,
      availableRecordedLectures: totalRecordedLectures,
    },
    business,
  };
}
