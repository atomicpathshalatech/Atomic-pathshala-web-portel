import "server-only";
import { prisma } from "@/lib/db";
import {
  NotificationCategory,
  NotificationPriority,
  NotificationType,
} from "./types";
import { triggerNotificationEvent } from "./engine";
import { toISTDateKey, previousISTDateKey, getISTDayBounds } from "@/lib/attendance/streak-engine";
import { formatDurationSeconds } from "@/lib/analytics/ist-dates";
import { NOT_RECORDED_SLOT } from "@/lib/recorded-lectures/visibility";
import {
  attendanceScore,
  computeEfficiency,
  foldEvents,
  accuracyOf,
  DAILY_PRACTICE_TARGET,
  DAILY_FOCUS_TARGET_MIN,
  WEEKLY_PRACTICE_TARGET,
  WEEKLY_FOCUS_TARGET_MIN,
} from "./performance-math";

/**
 * Daily & weekly student performance reports (Parts E & F).
 *
 * Every number here is read from real, already-recorded activity:
 *  - StudentLearningEvent: the canonical, zero-fabrication activity log written
 *    by recordLearningActivity() on class join/watch, test & DPP scoring, quiz
 *    attempts and NCERT practice (see src/lib/attendance/streak-engine.ts).
 *  - StudentAttendance: the IST-day attendance row (PRESENT/ABSENT/EXCUSED).
 *  - BatchSchedule: what was actually scheduled for the student's batches.
 *
 * Nothing is invented. A student with no activity gets an honest zero report.
 *
 * Delivery note (Phase 2, intentionally migration-free): reports are dispatched
 * through the central engine as NotificationType.GENERAL with an explicit
 * SYSTEM category and LOW priority — so in-app always lands and push respects
 * quiet hours (no 10 PM pings for students who sleep). Dedicated
 * DAILY_PERFORMANCE_REPORT / WEEKLY_PERFORMANCE_REPORT enum values, a
 * PERFORMANCE category and per-category preference toggles are a follow-up that
 * needs a coordinated production DB migration (this project's prod schema is
 * ahead of local migration history, so enum changes are done deliberately).
 */

// --- Shared types ------------------------------------------------------------
interface ActiveStudent {
  studentId: string;
  userId: string;
  batchIds: string[];
}

/** Active, enrolled students with their active batch ids. Shared by all jobs. */
async function getActiveStudents(): Promise<ActiveStudent[]> {
  const rows = await prisma.student.findMany({
    where: {
      user: { status: "ACTIVE" },
      batchEnrollments: { some: { status: "ACTIVE" } },
    },
    select: {
      id: true,
      userId: true,
      batchEnrollments: { where: { status: "ACTIVE" }, select: { batchId: true } },
    },
  });
  return rows
    .filter((r) => Boolean(r.userId))
    .map((r) => ({
      studentId: r.id,
      userId: r.userId,
      batchIds: r.batchEnrollments.map((e) => e.batchId),
    }));
}

/** Count non-cancelled, non-test LIVE class slots scheduled in a UTC window, grouped by batch. */
async function scheduledClassCountByBatch(
  batchIds: string[],
  start: Date,
  end: Date
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (batchIds.length === 0) return counts;
  const slots = await prisma.batchSchedule.findMany({
    where: {
      batchId: { in: batchIds },
      startsAt: { gte: start, lte: end },
      status: { not: "CANCELLED" },
      isTest: false,
      ...NOT_RECORDED_SLOT,
    },
    select: { batchId: true },
  });
  for (const s of slots) counts.set(s.batchId, (counts.get(s.batchId) || 0) + 1);
  return counts;
}

function studentScheduledCount(student: ActiveStudent, byBatch: Map<string, number>): number {
  let n = 0;
  for (const b of student.batchIds) n += byBatch.get(b) || 0;
  return n;
}

// --- DAILY (Part E, 10 PM IST) ----------------------------------------------
export async function sendDailyPerformanceReports(refDate: Date = new Date()): Promise<{
  sent: number;
  students: number;
}> {
  const dateKey = toISTDateKey(refDate);
  const { start, end } = getISTDayBounds(dateKey);
  const students = await getActiveStudents();
  if (students.length === 0) return { sent: 0, students: 0 };

  const studentIds = students.map((s) => s.studentId);
  const allBatchIds = Array.from(new Set(students.flatMap((s) => s.batchIds)));

  const [events, attendance, scheduledByBatch] = await Promise.all([
    prisma.studentLearningEvent.findMany({
      where: { studentId: { in: studentIds }, attendanceDate: dateKey },
      select: {
        id: true,
        studentId: true,
        category: true,
        action: true,
        isCompleted: true,
        sourceEntityId: true,
        questionsAttempted: true,
        correctAnswers: true,
        incorrectAnswers: true,
        durationSeconds: true,
      },
    }),
    prisma.studentAttendance.findMany({
      where: { studentId: { in: studentIds }, attendanceDate: dateKey },
      select: { studentId: true, status: true, totalActiveSeconds: true },
    }),
    scheduledClassCountByBatch(allBatchIds, start, end),
  ]);

  const eventsByStudent = new Map<string, typeof events>();
  for (const ev of events) {
    const arr = eventsByStudent.get(ev.studentId) || [];
    arr.push(ev);
    eventsByStudent.set(ev.studentId, arr);
  }
  const statusByStudent = new Map(attendance.map((a) => [a.studentId, a.status as string]));
  // Real total time on the app that day (heartbeat-credited), distinct from the
  // focused study-seconds summed off the activity events.
  const appSecondsByStudent = new Map(attendance.map((a) => [a.studentId, a.totalActiveSeconds]));

  let sent = 0;
  for (const s of students) {
    const totals = foldEvents(eventsByStudent.get(s.studentId) || []);
    const status = statusByStudent.get(s.studentId) ?? "ABSENT";
    const appSeconds = appSecondsByStudent.get(s.studentId) ?? 0;
    const scheduled = studentScheduledCount(s, scheduledByBatch);
    const accuracy = accuracyOf(totals.correct, totals.incorrect);
    const studyMinutes = Math.round(totals.studySeconds / 60);
    const efficiency = computeEfficiency({
      attendanceScore: attendanceScore(status),
      accuracyPercent: accuracy,
      questionsAttempted: totals.questionsAttempted,
      studyMinutes,
      practiceTarget: DAILY_PRACTICE_TARGET,
      focusTarget: DAILY_FOCUS_TARGET_MIN,
    });

    const hasActivity =
      totals.classesAttended +
        totals.testsAttempted +
        totals.dppsCompleted +
        totals.quizzesAttempted +
        totals.questionsAttempted >
      0;

    let body: string;
    if (!hasActivity && status !== "PRESENT") {
      body =
        "No learning activity was recorded today. A short practice session tomorrow is all it takes to keep your streak alive. 💪";
    } else {
      const lines = [
        `• Live classes attended: ${totals.liveClassesAttended}${scheduled > 0 ? `/${scheduled}` : ""}`,
        `• Recorded classes watched: ${totals.recordedClassesWatched}`,
        `• Tests attempted: ${totals.testsAttempted}`,
        `• DPPs completed: ${totals.dppsCompleted}`,
        `• Quizzes attempted: ${totals.quizzesAttempted}`,
        `• Questions practiced: ${totals.questionsAttempted}${accuracy !== null ? ` (Accuracy ${accuracy}%)` : ""}`,
        `• Time on app: ${formatDurationSeconds(appSeconds)}`,
        `• Focused study time: ${formatDurationSeconds(totals.studySeconds)}`,
        `• Overall efficiency: ${efficiency}%`,
      ];
      body = lines.join("\n");
    }

    const res = await triggerNotificationEvent({
      eventType: NotificationType.GENERAL,
      category: NotificationCategory.SYSTEM,
      priority: NotificationPriority.LOW,
      recipientUserIds: [s.userId],
      title: "Your Daily Performance Report",
      body,
      deepLink: "/performance",
      actionType: "VIEW_PERFORMANCE",
      actionUrl: "/performance",
      metadata: {
        reportType: "DAILY_PERFORMANCE",
        date: dateKey,
        classesAttended: totals.classesAttended,
        liveClassesAttended: totals.liveClassesAttended,
        recordedClassesWatched: totals.recordedClassesWatched,
        classesScheduled: scheduled,
        testsAttempted: totals.testsAttempted,
        dppsCompleted: totals.dppsCompleted,
        quizzesAttempted: totals.quizzesAttempted,
        questionsAttempted: totals.questionsAttempted,
        correct: totals.correct,
        incorrect: totals.incorrect,
        accuracyPercent: accuracy,
        studySeconds: totals.studySeconds,
        appActiveSeconds: appSeconds,
        efficiency,
        attendanceStatus: status,
      },
      idempotencyKey: `daily-performance:${s.userId}:${dateKey}`,
    });
    if (!res.skipped) sent++;
  }

  return { sent, students: students.length };
}

// --- WEEKLY (Part F, Sunday 8 PM IST) ---------------------------------------
function lastNISTDateKeys(endKey: string, n: number): string[] {
  const keys: string[] = [endKey];
  let cur = endKey;
  for (let i = 1; i < n; i++) {
    cur = previousISTDateKey(cur);
    keys.push(cur);
  }
  return keys;
}

export async function sendWeeklyPerformanceReports(refDate: Date = new Date()): Promise<{
  sent: number;
  students: number;
}> {
  const todayKey = toISTDateKey(refDate);
  const thisWeekKeys = lastNISTDateKeys(todayKey, 7);
  const prevWeekKeys = lastNISTDateKeys(previousISTDateKey(thisWeekKeys[thisWeekKeys.length - 1]!), 7);
  const weekStartKey = thisWeekKeys[thisWeekKeys.length - 1]!;

  const students = await getActiveStudents();
  if (students.length === 0) return { sent: 0, students: 0 };

  const studentIds = students.map((s) => s.studentId);
  const allBatchIds = Array.from(new Set(students.flatMap((s) => s.batchIds)));

  // Window bounds: start of the oldest day of this week → end of today.
  const weekStart = getISTDayBounds(weekStartKey).start;
  const weekEnd = getISTDayBounds(todayKey).end;

  const [thisEvents, prevEvents, thisAttendance, scheduledByBatch] = await Promise.all([
    prisma.studentLearningEvent.findMany({
      where: { studentId: { in: studentIds }, attendanceDate: { in: thisWeekKeys } },
      select: {
        id: true,
        studentId: true,
        category: true,
        action: true,
        isCompleted: true,
        sourceEntityId: true,
        questionsAttempted: true,
        correctAnswers: true,
        incorrectAnswers: true,
        durationSeconds: true,
      },
    }),
    prisma.studentLearningEvent.findMany({
      where: { studentId: { in: studentIds }, attendanceDate: { in: prevWeekKeys } },
      select: {
        studentId: true,
        correctAnswers: true,
        incorrectAnswers: true,
      },
    }),
    prisma.studentAttendance.findMany({
      where: { studentId: { in: studentIds }, attendanceDate: { in: thisWeekKeys } },
      select: { studentId: true, status: true, totalActiveSeconds: true },
    }),
    scheduledClassCountByBatch(allBatchIds, weekStart, weekEnd),
  ]);

  const thisByStudent = new Map<string, typeof thisEvents>();
  for (const ev of thisEvents) {
    const arr = thisByStudent.get(ev.studentId) || [];
    arr.push(ev);
    thisByStudent.set(ev.studentId, arr);
  }

  // Previous-week accuracy per student (for the honest week-over-week delta).
  const prevAcc = new Map<string, { correct: number; incorrect: number }>();
  for (const ev of prevEvents) {
    const cur = prevAcc.get(ev.studentId) || { correct: 0, incorrect: 0 };
    cur.correct += ev.correctAnswers;
    cur.incorrect += ev.incorrectAnswers;
    prevAcc.set(ev.studentId, cur);
  }

  // Present-day counts + total app time per student across the week.
  const presentDays = new Map<string, number>();
  const appSecondsByStudent = new Map<string, number>();
  for (const a of thisAttendance) {
    if (a.status === "PRESENT") presentDays.set(a.studentId, (presentDays.get(a.studentId) || 0) + 1);
    appSecondsByStudent.set(a.studentId, (appSecondsByStudent.get(a.studentId) || 0) + a.totalActiveSeconds);
  }

  let sent = 0;
  for (const s of students) {
    const totals = foldEvents(thisByStudent.get(s.studentId) || []);
    const scheduled = studentScheduledCount(s, scheduledByBatch);
    // Scheduled counts only LIVE (non-recorded) slots, so attendance % is live
    // attended vs live scheduled; recorded watches are reported separately.
    const attended = totals.liveClassesAttended;
    const attendancePct = scheduled > 0 ? Math.round((attended / scheduled) * 100) : null;
    const accuracy = accuracyOf(totals.correct, totals.incorrect);
    const studyMinutes = Math.round(totals.studySeconds / 60);
    const efficiency = computeEfficiency({
      // Weekly attendance score scales with attendance %; no data → 0.
      attendanceScore: attendancePct ?? 0,
      accuracyPercent: accuracy,
      questionsAttempted: totals.questionsAttempted,
      studyMinutes,
      practiceTarget: WEEKLY_PRACTICE_TARGET,
      focusTarget: WEEKLY_FOCUS_TARGET_MIN,
    });

    const prev = prevAcc.get(s.studentId);
    const prevAccuracy = prev ? accuracyOf(prev.correct, prev.incorrect) : null;
    let comparison = "";
    if (accuracy !== null && prevAccuracy !== null) {
      const delta = accuracy - prevAccuracy;
      if (delta > 0) comparison = `\n• You improved accuracy by ${delta}% vs last week. 📈`;
      else if (delta < 0) comparison = `\n• Accuracy dipped ${Math.abs(delta)}% vs last week — let's bounce back. 💪`;
      else comparison = `\n• Accuracy held steady vs last week.`;
    }

    const hasActivity =
      totals.classesAttended +
        totals.testsAttempted +
        totals.dppsCompleted +
        totals.quizzesAttempted +
        totals.questionsAttempted +
        (presentDays.get(s.studentId) || 0) >
      0;

    let body: string;
    if (!hasActivity) {
      body =
        "No activity was recorded this week. A fresh start next week — even 20 minutes a day builds momentum. 🚀";
    } else {
      const lines = [
        `• Live classes attended: ${attended}${scheduled > 0 ? `/${scheduled}` : ""}${attendancePct !== null ? ` (${attendancePct}%)` : ""}`,
        `• Recorded classes watched: ${totals.recordedClassesWatched}`,
        `• Days present: ${presentDays.get(s.studentId) || 0}/7`,
        `• Tests attempted: ${totals.testsAttempted}`,
        `• DPPs completed: ${totals.dppsCompleted}`,
        `• Quizzes attempted: ${totals.quizzesAttempted}`,
        `• Questions practiced: ${totals.questionsAttempted}${accuracy !== null ? ` (Accuracy ${accuracy}%)` : ""}`,
        `• Time on app: ${formatDurationSeconds(appSecondsByStudent.get(s.studentId) || 0)}`,
        `• Weekly efficiency: ${efficiency}%`,
      ];
      body = lines.join("\n") + comparison;
    }

    const res = await triggerNotificationEvent({
      eventType: NotificationType.GENERAL,
      category: NotificationCategory.SYSTEM,
      priority: NotificationPriority.LOW,
      recipientUserIds: [s.userId],
      title: "Your Weekly Performance Report",
      body,
      deepLink: "/performance",
      actionType: "VIEW_PERFORMANCE",
      actionUrl: "/performance",
      metadata: {
        reportType: "WEEKLY_PERFORMANCE",
        weekStart: weekStartKey,
        weekEnd: todayKey,
        classesAttended: totals.classesAttended,
        liveClassesAttended: totals.liveClassesAttended,
        recordedClassesWatched: totals.recordedClassesWatched,
        classesScheduled: scheduled,
        attendancePercent: attendancePct,
        daysPresent: presentDays.get(s.studentId) || 0,
        appActiveSeconds: appSecondsByStudent.get(s.studentId) || 0,
        testsAttempted: totals.testsAttempted,
        dppsCompleted: totals.dppsCompleted,
        quizzesAttempted: totals.quizzesAttempted,
        questionsAttempted: totals.questionsAttempted,
        correct: totals.correct,
        incorrect: totals.incorrect,
        accuracyPercent: accuracy,
        previousAccuracyPercent: prevAccuracy,
        studySeconds: totals.studySeconds,
        efficiency,
      },
      idempotencyKey: `weekly-performance:${s.userId}:${weekStartKey}`,
    });
    if (!res.skipped) sent++;
  }

  return { sent, students: students.length };
}
