import "server-only";
import { prisma } from "@/lib/db";
import { getISTDayBounds, toISTDateKey } from "@/lib/attendance/streak-engine";

export interface DailyReportData {
  date: string;
  status: "PRESENT" | "ABSENT" | "EXCUSED" | "FUTURE";
  summary: {
    attendanceStatus: string;
    totalRecordedActivities: number;
    totalQuestionsAttempted: number;
    classesViewed: number;
    testsSubmitted: number;
    dppsCompleted: number;
  };
  appActivity: {
    appOpened: boolean;
    firstAppOpenAt: string | null;
    lastActivityAt: string | null;
    sessionCount: number;
    totalActiveSeconds: number;
    deviceTypes: string[];
  };
  classes: Array<{
    id: string;
    kind: "LIVE_CLASS" | "RECORDED_CLASS";
    title: string;
    subject: string | null;
    chapter: string | null;
    teacherName: string | null;
    durationSeconds: number;
    progressPercent: number | null;
    isCompleted: boolean;
    action: string;
    occurredAt: string;
  }>;
  questionPractice: Array<{
    id: string;
    title: string;
    subject: string | null;
    chapter: string | null;
    topic: string | null;
    questionsAttempted: number;
    correctAnswers: number;
    incorrectAnswers: number;
    skippedQuestions: number;
    accuracyPercent: number | null;
    isCompleted: boolean;
    occurredAt: string;
  }>;
  tests: Array<{
    id: string;
    title: string;
    subject: string | null;
    action: string;
    score: number | null;
    maxScore: number | null;
    questionsAttempted: number;
    correctAnswers: number;
    incorrectAnswers: number;
    accuracyPercent: number | null;
    occurredAt: string;
  }>;
  dpps: Array<{
    id: string;
    title: string;
    subject: string | null;
    action: string;
    questionsAttempted: number;
    correctAnswers: number;
    incorrectAnswers: number;
    score: number | null;
    isCompleted: boolean;
    occurredAt: string;
  }>;
  otherActivities: Array<{
    id: string;
    category: string;
    title: string;
    subject: string | null;
    action: string;
    occurredAt: string;
  }>;
}

/**
 * Builds the complete, verified Daily Activity Report for a given student and IST date.
 * Combines StudentLearningEvent rows with historical source tables (zero fabricated data).
 */
export async function getStudentDailyReport(studentId: string, dateKey: string): Promise<DailyReportData> {
  const todayIST = toISTDateKey(new Date());
  const isFuture = dateKey > todayIST;
  const { start, end } = getISTDayBounds(dateKey);

  const [student, attendance, events] = await Promise.all([
    prisma.student.findUnique({ where: { id: studentId }, select: { userId: true } }),
    prisma.studentAttendance.findUnique({
      where: { studentId_attendanceDate: { studentId, attendanceDate: dateKey } },
    }),
    prisma.studentLearningEvent.findMany({
      where: { studentId, attendanceDate: dateKey },
      orderBy: { occurredAt: "desc" },
    }),
  ]);

  const status: DailyReportData["status"] = isFuture
    ? "FUTURE"
    : attendance?.status ?? "ABSENT";

  const classes: DailyReportData["classes"] = [];
  const questionPractice: DailyReportData["questionPractice"] = [];
  const tests: DailyReportData["tests"] = [];
  const dpps: DailyReportData["dpps"] = [];
  const otherActivities: DailyReportData["otherActivities"] = [];

  for (const ev of events) {
    if (ev.category === "LIVE_CLASS" || ev.category === "RECORDED_CLASS") {
      classes.push({
        id: ev.id,
        kind: ev.category,
        title: ev.title || (ev.category === "LIVE_CLASS" ? "Live Class" : "Recorded Lecture"),
        subject: ev.subject,
        chapter: ev.chapter,
        teacherName: ev.teacherName,
        durationSeconds: ev.durationSeconds,
        progressPercent: ev.progressPercent,
        isCompleted: ev.isCompleted,
        action: ev.action,
        occurredAt: ev.occurredAt.toISOString(),
      });
    } else if (ev.category === "QUESTION_PRACTICE" || ev.category === "PYQ") {
      questionPractice.push({
        id: ev.id,
        title: ev.title || "Question Practice",
        subject: ev.subject,
        chapter: ev.chapter,
        topic: ev.topic,
        questionsAttempted: ev.questionsAttempted,
        correctAnswers: ev.correctAnswers,
        incorrectAnswers: ev.incorrectAnswers,
        skippedQuestions: ev.skippedQuestions,
        accuracyPercent: ev.accuracyPercent,
        isCompleted: ev.isCompleted,
        occurredAt: ev.occurredAt.toISOString(),
      });
    } else if (ev.category === "TEST") {
      tests.push({
        id: ev.id,
        title: ev.title || "Test",
        subject: ev.subject,
        action: ev.action,
        score: ev.score,
        maxScore: ev.maxScore,
        questionsAttempted: ev.questionsAttempted,
        correctAnswers: ev.correctAnswers,
        incorrectAnswers: ev.incorrectAnswers,
        accuracyPercent: ev.accuracyPercent,
        occurredAt: ev.occurredAt.toISOString(),
      });
    } else if (ev.category === "DPP") {
      dpps.push({
        id: ev.id,
        title: ev.title || "DPP",
        subject: ev.subject,
        action: ev.action,
        questionsAttempted: ev.questionsAttempted,
        correctAnswers: ev.correctAnswers,
        incorrectAnswers: ev.incorrectAnswers,
        score: ev.score,
        isCompleted: ev.isCompleted,
        occurredAt: ev.occurredAt.toISOString(),
      });
    } else if (ev.category !== "APP_OPEN") {
      otherActivities.push({
        id: ev.id,
        category: ev.category,
        title: ev.title || ev.category,
        subject: ev.subject,
        action: ev.action,
        occurredAt: ev.occurredAt.toISOString(),
      });
    }
  }

  // Historical fallback: if no StudentLearningEvent rows exist for this date,
  // inspect existing source tables for verified historical records.
  if (events.length === 0 && student && !isFuture) {
    const [liveAtts, watches, attempts, quizzes, ncertProgs, doubts] = await Promise.all([
      prisma.liveClassAttendance.findMany({
        where: { studentId, joinedAt: { gte: start, lt: end } },
        include: { whiteboardSession: { include: { batchSchedule: true } } },
      }),
      prisma.videoWatch.findMany({
        where: { studentId, lastWatchedAt: { gte: start, lt: end }, watchedSec: { gt: 0 } },
        include: { lecture: { include: { chapter: { include: { subject: true } } } } },
      }),
      prisma.attempt.findMany({
        where: { studentId, startedAt: { gte: start, lt: end } },
        include: { test: true, answers: true },
      }),
      prisma.quizAttempt.findMany({
        where: { userId: student.userId, createdAt: { gte: start, lt: end } },
      }),
      prisma.ncertStudentPageProgress.findMany({
        where: { studentId, startedAt: { gte: start, lt: end } },
      }),
      prisma.doubt.findMany({
        where: { studentId, createdAt: { gte: start, lt: end } },
      }),
    ]);

    for (const la of liveAtts) {
      classes.push({
        id: `hist-live-${la.id}`,
        kind: "LIVE_CLASS",
        title: la.whiteboardSession?.batchSchedule?.title || la.whiteboardSession?.title || "Live Class",
        subject: la.whiteboardSession?.batchSchedule?.subject || null,
        chapter: null,
        teacherName: null,
        durationSeconds: la.activeDurationSec,
        progressPercent: null,
        isCompleted: la.activeDurationSec > 60,
        action: "JOINED",
        occurredAt: la.joinedAt.toISOString(),
      });
    }

    for (const w of watches) {
      const pct = w.durationSec && w.durationSec > 0 ? Math.min(100, Math.round((w.lastPositionSec / w.durationSec) * 100)) : null;
      classes.push({
        id: `hist-watch-${w.id}`,
        kind: "RECORDED_CLASS",
        title: w.lecture?.title || "Recorded Lecture",
        subject: w.lecture?.chapter?.subject?.title || null,
        chapter: w.lecture?.chapter?.title || null,
        teacherName: null,
        durationSeconds: w.watchedSec,
        progressPercent: pct,
        isCompleted: pct !== null && pct >= 90,
        action: "WATCHED",
        occurredAt: w.lastWatchedAt.toISOString(),
      });
    }

    for (const a of attempts) {
      if (!a.test) continue;
      const isDpp = a.test.testType === "DPP" || String(a.test.code ?? "").toUpperCase().startsWith("DPP");
      const correct = a.answers.filter((ans) => ans.isCorrect === true).length;
      const incorrect = a.answers.filter((ans) => ans.isCorrect === false).length;
      const attempted = correct + incorrect;
      const isSubmitted = a.status === "SUBMITTED" || a.status === "AUTO_SUBMITTED";
      if (isDpp) {
        dpps.push({
          id: `hist-dpp-${a.id}`,
          title: a.test.name,
          subject: null,
          action: a.status,
          questionsAttempted: attempted,
          correctAnswers: correct,
          incorrectAnswers: incorrect,
          score: a.score,
          isCompleted: isSubmitted,
          occurredAt: (a.submittedAt || a.startedAt).toISOString(),
        });
      } else {
        tests.push({
          id: `hist-test-${a.id}`,
          title: a.test.name,
          subject: null,
          action: a.status,
          score: a.score,
          maxScore: null,
          questionsAttempted: attempted,
          correctAnswers: correct,
          incorrectAnswers: incorrect,
          accuracyPercent: attempted > 0 ? Math.round((correct / attempted) * 1000) / 10 : null,
          occurredAt: (a.submittedAt || a.startedAt).toISOString(),
        });
      }
    }

    for (const q of quizzes) {
      questionPractice.push({
        id: `hist-quiz-${q.id}`,
        title: q.topic ? `${q.subject} — ${q.topic}` : `${q.subject} Quiz`,
        subject: q.subject,
        chapter: null,
        topic: q.topic,
        questionsAttempted: q.correct + q.wrong,
        correctAnswers: q.correct,
        incorrectAnswers: q.wrong,
        skippedQuestions: q.unattempted,
        accuracyPercent: q.accuracy,
        isCompleted: true,
        occurredAt: q.createdAt.toISOString(),
      });
    }

    for (const np of ncertProgs) {
      questionPractice.push({
        id: `hist-ncert-${np.id}`,
        title: `NCERT Practice — Page ${np.pageNumber}`,
        subject: null,
        chapter: null,
        topic: null,
        questionsAttempted: np.questionsAttempted,
        correctAnswers: np.correctAnswers,
        incorrectAnswers: np.incorrectAnswers,
        skippedQuestions: 0,
        accuracyPercent: np.accuracy,
        isCompleted: np.status === "COMPLETED",
        occurredAt: (np.completedAt || np.startedAt).toISOString(),
      });
    }

    for (const d of doubts) {
      otherActivities.push({
        id: `hist-doubt-${d.id}`,
        category: "DOUBT",
        title: d.body.slice(0, 80),
        subject: d.subject,
        action: d.status,
        occurredAt: d.createdAt.toISOString(),
      });
    }
  }

  const totalQuestionsAttempted =
    questionPractice.reduce((s, q) => s + q.questionsAttempted, 0) +
    tests.reduce((s, t) => s + t.questionsAttempted, 0) +
    dpps.reduce((s, d) => s + d.questionsAttempted, 0);

  const totalRecordedActivities =
    classes.length + questionPractice.length + tests.length + dpps.length + otherActivities.length;

  return {
    date: dateKey,
    status,
    summary: {
      attendanceStatus: status,
      totalRecordedActivities,
      totalQuestionsAttempted,
      classesViewed: classes.length,
      testsSubmitted: tests.filter((t) => t.action === "SUBMITTED" || t.action === "AUTO_SUBMITTED").length,
      dppsCompleted: dpps.filter((d) => d.isCompleted).length,
    },
    appActivity: {
      appOpened: status === "PRESENT",
      firstAppOpenAt: attendance?.firstAppOpenAt?.toISOString() ?? null,
      lastActivityAt: attendance?.lastActivityAt?.toISOString() ?? null,
      sessionCount: attendance?.sessionCount ?? 0,
      totalActiveSeconds: attendance?.totalActiveSeconds ?? 0,
      deviceTypes: attendance?.deviceTypes ?? [],
    },
    classes,
    questionPractice,
    tests,
    dpps,
    otherActivities,
  };
}
