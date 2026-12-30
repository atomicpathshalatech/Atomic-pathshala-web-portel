/**
 * Pure performance-report math (no DB, no "server-only").
 *
 * Extracted from performanceReport.ts so the aggregation and the efficiency
 * formula can be unit-tested with synthetic data (scripts/verify_performance_
 * aggregation.ts) without a database or the Next server runtime. Every function
 * here is deterministic and side-effect free.
 */

// --- Transparent efficiency model -------------------------------------------
// Efficiency is a weighted blend of four 0-100 sub-scores from real signals.
// Weights sum to 1; a student with zero activity scores 0. Documented and
// deterministic — never random (Part E, "Overall Daily Efficiency").
export const DAILY_PRACTICE_TARGET = 50; // questions/day that counts as full practice score
export const DAILY_FOCUS_TARGET_MIN = 60; // minutes/day that counts as full focus score
export const WEEKLY_PRACTICE_TARGET = 300;
export const WEEKLY_FOCUS_TARGET_MIN = 300;

export const W_ATTENDANCE = 0.3;
export const W_ACCURACY = 0.3;
export const W_PRACTICE = 0.2;
export const W_FOCUS = 0.2;

export function attendanceScore(status: string | null | undefined): number {
  if (status === "PRESENT") return 100;
  if (status === "EXCUSED") return 60;
  return 0;
}

export function computeEfficiency(opts: {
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

export interface EventTotals {
  classesAttended: number; // live + recorded, de-duped (kept for back-compat)
  liveClassesAttended: number;
  recordedClassesWatched: number;
  testsAttempted: number;
  testsSubmitted: number;
  dppsCompleted: number;
  quizzesAttempted: number;
  questionsAttempted: number;
  correct: number;
  incorrect: number;
  studySeconds: number; // focused time summed from activity events (NOT total app time)
}

export interface RawLearningEvent {
  id: string;
  category: string;
  action: string;
  isCompleted: boolean;
  sourceEntityId: string | null;
  questionsAttempted: number;
  correctAnswers: number;
  incorrectAnswers: number;
  durationSeconds: number;
}

export const CLASS_CATEGORIES = new Set(["LIVE_CLASS", "RECORDED_CLASS"]);
export const QUIZ_CATEGORIES = new Set(["QUESTION_PRACTICE", "PYQ"]);
const SUBMITTED_ACTIONS = new Set(["SUBMITTED", "AUTO_SUBMITTED"]);

export function emptyTotals(): EventTotals {
  return {
    classesAttended: 0,
    liveClassesAttended: 0,
    recordedClassesWatched: 0,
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

/**
 * Roll up a student's raw learning events into de-duplicated activity totals.
 * Classes/tests/DPPs are counted once per source entity (a class watched in
 * several sessions is one attended class); question counts are summed.
 */
export function foldEvents(events: RawLearningEvent[]): EventTotals {
  const t = emptyTotals();
  const classIds = new Set<string>();
  const liveClassIds = new Set<string>();
  const recordedClassIds = new Set<string>();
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
      if (ev.category === "RECORDED_CLASS") recordedClassIds.add(key);
      else liveClassIds.add(key);
    } else if (ev.category === "TEST") {
      testIds.add(key);
      if (SUBMITTED_ACTIONS.has(ev.action) || ev.isCompleted) {
        testSubmittedIds.add(key);
      }
    } else if (ev.category === "DPP") {
      if (ev.isCompleted || SUBMITTED_ACTIONS.has(ev.action)) {
        dppDoneIds.add(key);
      }
    } else if (QUIZ_CATEGORIES.has(ev.category)) {
      t.quizzesAttempted += 1;
    }
  }

  t.classesAttended = classIds.size;
  t.liveClassesAttended = liveClassIds.size;
  t.recordedClassesWatched = recordedClassIds.size;
  t.testsAttempted = testIds.size;
  t.testsSubmitted = testSubmittedIds.size;
  t.dppsCompleted = dppDoneIds.size;
  return t;
}

export function accuracyOf(correct: number, incorrect: number): number | null {
  const attempted = correct + incorrect;
  return attempted > 0 ? Math.round((correct / attempted) * 100) : null;
}
