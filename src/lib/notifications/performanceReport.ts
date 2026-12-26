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

// --- Transparent efficiency model -------------------------------------------
// Efficiency is a weighted blend of four 0-100 sub-scores from real signals.
// Weights sum to 1; a student with zero activity scores 0. Documented and
// deterministic — never random (Part E, "Overall Daily Efficiency").
const DAILY_PRACTICE_TARGET = 50; // questions/day that counts as full practice score
const DAILY_FOCUS_TARGET_MIN = 60; // minutes/day that counts as full focus score
const WEEKLY_PRACTICE_TARGET = 300;
const WEEKLY_FOCUS_TARGET_MIN = 300;

const W_ATTENDANCE = 0.3;
const W_ACCURACY = 0.3;
const W_PRACTICE = 0.2;
const W_FOCUS = 0.2;

function attendanceScore(status: string | null | undefined): number {
  if (status === "PRESENT") return 100;
  if (status === "EXCUSED") return 60;
  return 0;
}

function computeEfficiency(opts: {
  attendanceScore: number;
  accuracyPercent: number | null;
  questionsAttempted: number;
  studyMinutes: number;
  practiceTarget: number;
  focusTarget: number;
}): number {
  const accuracy = opts.questionsAttempted > 0 && opts.accuracyPercent !== null ? opts.accuracyPercent : 0;
  const practice = Math.min(100, (opts.questionsAttempted / opts.practiceTarget) * 100);
  const focus = Math.min(100, (opts.studyMinutes / opts.focusTarget) * 100);
  return Math.round(
    W_ATTENDANCE * opts.attendanceScore +
      W_ACCURACY * accuracy +
      W_PRACTICE * practice +
      W_FOCUS * focus
  );
}

// --- Shared types ------------------------------------------------------------
interface ActiveStudent {
  studentId: string;
  userId: string;
  batchIds: string[];
}

interface EventTotals {
  classesAttended: number;
  testsAttempted: number;
  testsSubmitted: number;
  dppsCompleted: number;
  quizzesAttempted: number;
  questionsAttempted: number;
  correct: number;
  incorrect: number;
  studySeconds: number;
}

const CLASS_CATEGORIES = new Set(["LIVE_CLASS", "RECORDED_CLASS"]);
const QUIZ_CATEGORIES = new Set(["QUESTION_PRACTICE", "PYQ"]);

function emptyTotals(): EventTotals {
  return {
    classesAttended: 0,
    testsAttempted: 0,
    testsSubmitted: 0,
    dppsCompleted: 0,
    quizzesAttempted: 0,
    questionsAttempted: 0,
    correct: 0,
    incorrect: 0,
    studySeconds: 0,
  };
}

/** Roll up a student's raw learning events into de-duplicated activity totals. */
function foldEvents(
  events: Array<{
    category: string;
    action: string;
    isCompleted: boolean;
    sourceEntityId: string | null;
    id: string;
    questionsAttempted: number;
    correctAnswers: number;
    incorrectAnswers: number;
    durationSeconds: number;
  }>
): EventTotals {
  const t = emptyTotals();
  const classIds = new Set<string>();
  const testIds = new Set<string>();
  const testSubmittedIds = new Set<string>();
  const dppDoneIds = new Set<string>();

  for (const ev of events) {
    const key = ev.sourceEntityId || ev.id;
    t.questionsAttempted += ev.questionsAttempted;
    t.correct += ev.correctAnswers;
    t.incorrect += ev.incorrectAnswers;
    t.studySeconds += ev.durationSeconds;

    if (CLASS_CATEGORIES.has(ev.category)) {
      classIds.add(key);
    } else if (ev.category === "TEST") {
      testIds.add(key);
      if (ev.action === "SUBMITTED" || ev.action === "AUTO_SUBMITTED" || ev.isCompleted) {
        testSubmittedIds.add(key);
      }
    } else if (ev.category === "DPP") {
      if (ev.isCompleted || ev.action === "SUBMITTED" || ev.action === "AUTO_SUBMITTED") {
        dppDoneIds.add(key);
      }
    } else if (QUIZ_CATEGORIES.has(ev.category)) {
      t.quizzesAttempted += 1;
    }
  }

  t.classesAttended = classIds.size;
  t.testsAttempted = testIds.size;
  t.testsSubmitted = testSubmittedIds.size;
  t.dppsCompleted = dppDoneIds.size;
  return t;
}

function accuracyOf(correct: number, incorrect: number): number | null {
  const attempted = correct + incorrect;
  return attempted > 0 ? Math.round((correct / attempted) * 100) : null;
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
      select: { studentId: true, status: true },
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

  let sent = 0;
  for (const s of students) {
    const totals = foldEvents(eventsByStudent.get(s.studentId) || []);
    const status = statusByStudent.get(s.studentId) ?? "ABSENT";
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
        `• Classes attended: ${totals.classesAttended}${scheduled > 0 ? `/${scheduled}` : ""}`,
        `• Tests attempted: ${totals.testsAttempted}`,
        `• DPPs completed: ${totals.dppsCompleted}`,
        `• Quizzes attempted: ${totals.quizzesAttempted}`,
        `• Questions practiced: ${totals.questionsAttempted}${accuracy !== null ? ` (Accuracy ${accuracy}%)` : ""}`,
        `• Study time: ${formatDurationSeconds(totals.studySeconds)}`,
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
        classesScheduled: scheduled,
        testsAttempted: totals.testsAttempted,
        dppsCompleted: totals.dppsCompleted,
        quizzesAttempted: totals.quizzesAttempted,
        questionsAttempted: totals.questionsAttempted,
        correct: totals.correct,
        incorrect: totals.incorrect,
        accuracyPercent: accuracy,
        studySeconds: totals.studySeconds,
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
      select: { studentId: true, status: true },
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

  // Present-day counts per student across the week.
  const presentDays = new Map<string, number>();
  for (const a of thisAttendance) {
    if (a.status === "PRESENT") presentDays.set(a.studentId, (presentDays.get(a.studentId) || 0) + 1);
  }

  let sent = 0;
  for (const s of students) {
    const totals = foldEvents(thisByStudent.get(s.studentId) || []);
    const scheduled = studentScheduledCount(s, scheduledByBatch);
    const attended = totals.classesAttended;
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
        `• Classes attended: ${attended}${scheduled > 0 ? `/${scheduled}` : ""}${attendancePct !== null ? ` (${attendancePct}%)` : ""}`,
        `• Days present: ${presentDays.get(s.studentId) || 0}/7`,
        `• Tests attempted: ${totals.testsAttempted}`,
        `• DPPs completed: ${totals.dppsCompleted}`,
        `• Quizzes attempted: ${totals.quizzesAttempted}`,
        `• Questions practiced: ${totals.questionsAttempted}${accuracy !== null ? ` (Accuracy ${accuracy}%)` : ""}`,
        `• Study time: ${formatDurationSeconds(totals.studySeconds)}`,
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
        classesAttended: attended,
        classesScheduled: scheduled,
        attendancePercent: attendancePct,
        daysPresent: presentDays.get(s.studentId) || 0,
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
