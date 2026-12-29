/**
 * Unit verification for the performance-report math (Parts E/F).
 * Pure logic only — no database, no network. Run:  npx tsx scripts/verify_performance_aggregation.ts
 *
 * Proves that event folding de-duplicates classes/tests/DPPs correctly, sums
 * question/accuracy/study totals, and that the efficiency formula is the exact
 * documented weighted blend (never random).
 */
import {
  foldEvents,
  accuracyOf,
  attendanceScore,
  computeEfficiency,
  DAILY_PRACTICE_TARGET,
  DAILY_FOCUS_TARGET_MIN,
  WEEKLY_PRACTICE_TARGET,
  WEEKLY_FOCUS_TARGET_MIN,
  type RawLearningEvent,
} from "../src/lib/notifications/performance-math";

let passed = 0;
let failed = 0;

function eq(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
  }
}

function ev(partial: Partial<RawLearningEvent> & { id: string; category: string }): RawLearningEvent {
  return {
    action: "ATTEMPTED",
    isCompleted: false,
    sourceEntityId: null,
    questionsAttempted: 0,
    correctAnswers: 0,
    incorrectAnswers: 0,
    durationSeconds: 0,
    ...partial,
  };
}

console.log("1) foldEvents — de-duplication & summing");
{
  const events: RawLearningEvent[] = [
    ev({ id: "e1", category: "LIVE_CLASS", sourceEntityId: "c1", action: "JOINED", durationSeconds: 3000 }),
    ev({ id: "e2", category: "LIVE_CLASS", sourceEntityId: "c1", action: "COMPLETED", durationSeconds: 1200 }), // same class
    ev({ id: "e3", category: "RECORDED_CLASS", sourceEntityId: "r1", durationSeconds: 600 }),
    ev({ id: "e4", category: "TEST", sourceEntityId: "t1", action: "SUBMITTED", isCompleted: true, questionsAttempted: 30, correctAnswers: 24, incorrectAnswers: 6, durationSeconds: 1800 }),
    ev({ id: "e5", category: "DPP", sourceEntityId: "d1", action: "SUBMITTED", isCompleted: true, questionsAttempted: 10, correctAnswers: 7, incorrectAnswers: 3, durationSeconds: 300 }),
    ev({ id: "e6", category: "DPP", sourceEntityId: "d1", action: "ATTEMPTED", questionsAttempted: 5, correctAnswers: 3, incorrectAnswers: 2 }), // same DPP, counts once
    ev({ id: "e7", category: "QUESTION_PRACTICE", questionsAttempted: 20, correctAnswers: 15, incorrectAnswers: 5, durationSeconds: 400 }),
    ev({ id: "e8", category: "PYQ", questionsAttempted: 10, correctAnswers: 6, incorrectAnswers: 4, durationSeconds: 200 }),
  ];
  const t = foldEvents(events);
  eq("classesAttended (c1 once + r1)", t.classesAttended, 2);
  eq("liveClassesAttended (c1 once)", t.liveClassesAttended, 1);
  eq("recordedClassesWatched (r1)", t.recordedClassesWatched, 1);
  eq("testsAttempted", t.testsAttempted, 1);
  eq("testsSubmitted", t.testsSubmitted, 1);
  eq("dppsCompleted (d1 once)", t.dppsCompleted, 1);
  eq("quizzesAttempted (practice + pyq)", t.quizzesAttempted, 2);
  eq("questionsAttempted summed", t.questionsAttempted, 75);
  eq("correct summed", t.correct, 55);
  eq("incorrect summed", t.incorrect, 20);
  eq("studySeconds summed", t.studySeconds, 7500);
}

console.log("2) foldEvents — empty => honest zeros");
{
  const t = foldEvents([]);
  eq("all zero", t, {
    classesAttended: 0, liveClassesAttended: 0, recordedClassesWatched: 0,
    testsAttempted: 0, testsSubmitted: 0, dppsCompleted: 0,
    quizzesAttempted: 0, questionsAttempted: 0, correct: 0, incorrect: 0, studySeconds: 0,
  });
}

console.log("3) accuracyOf");
{
  eq("55/75 => 73", accuracyOf(55, 20), 73);
  eq("no attempts => null", accuracyOf(0, 0), null);
  eq("perfect => 100", accuracyOf(10, 0), 100);
}

console.log("4) attendanceScore mapping");
{
  eq("PRESENT", attendanceScore("PRESENT"), 100);
  eq("EXCUSED", attendanceScore("EXCUSED"), 60);
  eq("ABSENT", attendanceScore("ABSENT"), 0);
  eq("undefined", attendanceScore(undefined), 0);
}

console.log("5) computeEfficiency — daily, full activity (example from spec)");
{
  // PRESENT(100)*0.3 + acc 73*0.3 + practice min(100,75/50)=100*0.2 + focus min(100,125min/60)=100*0.2
  const e = computeEfficiency({
    attendanceScore: 100,
    accuracyPercent: 73,
    questionsAttempted: 75,
    studyMinutes: 125,
    practiceTarget: DAILY_PRACTICE_TARGET,
    focusTarget: DAILY_FOCUS_TARGET_MIN,
  });
  eq("efficiency = 92", e, 92);
}

console.log("6) computeEfficiency — zero activity => 0");
{
  const e = computeEfficiency({
    attendanceScore: 0,
    accuracyPercent: null,
    questionsAttempted: 0,
    studyMinutes: 0,
    practiceTarget: DAILY_PRACTICE_TARGET,
    focusTarget: DAILY_FOCUS_TARGET_MIN,
  });
  eq("efficiency = 0", e, 0);
}

console.log("7) computeEfficiency — present but no questions (accuracy excluded)");
{
  // 100*0.3 + 0 + practice 0 + focus min(100,30/60=50)*0.2 = 30 + 10 = 40
  const e = computeEfficiency({
    attendanceScore: 100,
    accuracyPercent: null,
    questionsAttempted: 0,
    studyMinutes: 30,
    practiceTarget: DAILY_PRACTICE_TARGET,
    focusTarget: DAILY_FOCUS_TARGET_MIN,
  });
  eq("efficiency = 40", e, 40);
}

console.log("8) computeEfficiency — weekly targets");
{
  // attendancePct 80*0.3 + acc 60*0.3 + practice min(100,300/300=100)*0.2 + focus min(100,300/300=100)*0.2
  const e = computeEfficiency({
    attendanceScore: 80,
    accuracyPercent: 60,
    questionsAttempted: 300,
    studyMinutes: 300,
    practiceTarget: WEEKLY_PRACTICE_TARGET,
    focusTarget: WEEKLY_FOCUS_TARGET_MIN,
  });
  eq("weekly efficiency = 82", e, 82);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
