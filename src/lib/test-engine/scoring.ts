import "server-only";
import { prisma } from "@/lib/db";

/** The attempt's real deadline is whichever comes first: the test's own
 * duration counted from when the student started, or the schedule window's
 * close time — a student who starts 2 minutes before the slot closes
 * doesn't get the full duration, same as a real exam hall. Standalone
 * TestSeries tests have no schedule window, so scheduleEndsAt is nullable —
 * in that case the deadline is just the duration. */
export function computeDeadlineMs(
  attemptStartedAt: Date,
  durationMin: number,
  scheduleEndsAt: Date | null | undefined
) {
  const byDuration = attemptStartedAt.getTime() + durationMin * 60_000;
  if (!scheduleEndsAt) return byDuration;
  return Math.min(byDuration, scheduleEndsAt.getTime());
}

export type AttemptCounts = {
  correctCount: number;
  incorrectCount: number;
  unattemptedCount: number;
};

/**
 * correctCount/incorrectCount/unattemptedCount are no longer persisted
 * columns on Attempt (the Test Portal schema doesn't carry them) — compute
 * them on the fly from AttemptAnswer.isCorrect plus the test's total
 * question count, wherever the old code displayed them.
 */
export function computeAttemptCounts(
  answers: { isCorrect: boolean | null }[],
  totalQuestions: number
): AttemptCounts {
  let correctCount = 0;
  let incorrectCount = 0;
  for (const a of answers) {
    if (a.isCorrect === true) correctCount++;
    else if (a.isCorrect === false) incorrectCount++;
  }
  const unattemptedCount = Math.max(0, totalQuestions - answers.length);
  return { correctCount, incorrectCount, unattemptedCount };
}

/**
 * Server-authoritative scoring — walks every question on the test (via its
 * section(s)), matches it against whatever answer (if any) the student
 * saved, and computes isCorrect per answer plus the attempt's total score.
 * `isLate` decides SUBMITTED vs AUTO_SUBMITTED but never changes the score
 * itself. Used by both the explicit submit route and the lazy
 * expiry-detection path in the "my attempt" GET route, so an abandoned
 * attempt still gets scored the first time anyone asks about it.
 *
 * correctCount/incorrectCount/unattemptedCount are intentionally NOT
 * persisted here (no such columns on Attempt anymore) — callers that need
 * them should use computeAttemptCounts() against the returned answers.
 */
export async function finalizeAttempt(attemptId: string, isLate: boolean) {
  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      test: {
        include: {
          sections: {
            include: {
              questions: {
                include: { question: { include: { translations: true } } },
              },
            },
          },
        },
      },
      answers: true,
    },
  });
  if (!attempt || attempt.status !== "IN_PROGRESS") return attempt;
  if (!attempt.test) return attempt;

  const answerMap = new Map(attempt.answers.map((a) => [a.questionId, a]));
  let score = 0;
  const answerUpdates = [];

  const { extractCorrectOptionKeys, isAnswerCorrect } = await import("./answer-evaluator");

  for (const section of attempt.test.sections) {
    const isBio =
      section.name?.toLowerCase().includes("bio") ||
      section.subject?.toLowerCase().includes("bio") ||
      section.name?.toLowerCase().includes("botany") ||
      section.name?.toLowerCase().includes("zoology");
    const target = section.targetCount && section.targetCount > 0 ? section.targetCount : isBio ? 90 : 45;
    const questionsToScore = section.questions.slice(0, target);
    for (const sq of questionsToScore) {
      const ans = answerMap.get(sq.questionId);
      if (!ans) continue;

      const selected = Array.isArray(ans.selectedOptionIds) ? (ans.selectedOptionIds as string[]) : [];
      if (selected.length === 0) continue;

      const correctIds = extractCorrectOptionKeys(sq.question);
      const isCorrect = isAnswerCorrect(correctIds, selected, sq.question.type);

      const correctMarks = sq.marksOverride ?? section.marksPerQuestion ?? attempt.test.correctMarks;
      const incorrectMarks =
        sq.negativeMarksOverride ?? section.negativeMarks ?? attempt.test.incorrectMarks;

      score += isCorrect ? correctMarks : incorrectMarks;

      answerUpdates.push(prisma.attemptAnswer.update({ where: { id: ans.id }, data: { isCorrect } }));
    }
  }

  await prisma.$transaction([
    ...answerUpdates,
    prisma.attempt.update({
      where: { id: attemptId },
      data: {
        status: isLate ? "AUTO_SUBMITTED" : "SUBMITTED",
        submittedAt: new Date(),
        score,
      },
    }),
  ]);

  // XP for the leaderboard: finishing a test / DPP and each right answer.
  // Before, only lectures and live classes gave XP, so tests and DPPs —
  // most of what students do — never moved anyone up the leaderboard.
  // finalizeAttempt runs once per attempt (it returns early unless the
  // attempt is still IN_PROGRESS), so this can't be counted twice.
  try {
    const correct = answerUpdates.length > 0 ? (await prisma.attemptAnswer.count({ where: { attemptId, isCorrect: true } })) : 0;
    const isDpp = attempt.test.testType === "DPP" || String(attempt.test.code ?? "").toUpperCase().startsWith("DPP");
    const { awardActivityXp } = await import("@/lib/gamification/xp-engine");
    await awardActivityXp({
      studentId: attempt.studentId,
      activityName: isDpp ? "DPP_COMPLETION" : "TEST_SUBMISSION",
      sourceEntityId: attemptId,
      idempotencyKey: `${isDpp ? "DPP_COMPLETION" : "TEST_SUBMISSION"}:${attemptId}:${attempt.studentId}`,
      payload: { attemptId, testId: attempt.test.id, correct },
    });
    if (correct > 0) {
      await awardActivityXp({
        studentId: attempt.studentId,
        activityName: "CORRECT_ANSWER",
        sourceEntityId: attemptId,
        idempotencyKey: `TEST_CORRECT:${attemptId}:${attempt.studentId}`,
        customXp: correct * 10,
        payload: { attemptId, testId: attempt.test.id, correct },
      });
    }
    const totalTestQuestions = attempt.test.sections.reduce((acc, s) => acc + s.questions.length, 0);
    const scorePercent = totalTestQuestions > 0 ? Math.round((correct / totalTestQuestions) * 100) : 0;
    if (scorePercent >= 80) {
      await awardActivityXp({
        studentId: attempt.studentId,
        activityName: "TEST_PERFORMANCE",
        sourceEntityId: attemptId,
        idempotencyKey: `TEST_PERF:${attemptId}:${attempt.studentId}`,
        payload: { attemptId, testId: attempt.test.id, scorePercent },
      });
    }

  } catch (err) {
    console.error("Failed to award XP on submission:", err);
  }

  // Compute and persist full deterministic test analysis
  try {
    try {
      const [correctCount, incorrectCount] =
        answerUpdates.length > 0
          ? await Promise.all([
              prisma.attemptAnswer.count({ where: { attemptId, isCorrect: true } }),
              prisma.attemptAnswer.count({ where: { attemptId, isCorrect: false } }),
            ])
          : [0, 0];
      const isDpp = attempt.test.testType === "DPP" || String(attempt.test.code ?? "").toUpperCase().startsWith("DPP");
      const attempted = correctCount + incorrectCount;
      const totalQ = attempt.test.sections.reduce((acc, s) => acc + s.questions.length, 0);
      const skipped = Math.max(0, totalQ - attempted);
      const accuracyPercent = attempted > 0 ? Math.round((correctCount / attempted) * 1000) / 10 : 0;

      const { recordLearningActivity } = await import("@/lib/attendance/streak-engine");
      await recordLearningActivity({
        studentId: attempt.studentId,
        category: isDpp ? "DPP" : "TEST",
        action: isLate ? "AUTO_SUBMITTED" : "SUBMITTED",
        title: attempt.test.name,
        sourceEntityType: isDpp ? "Dpp" : "Test",
        sourceEntityId: attempt.test.id,
        idempotencyKey: `${isDpp ? "DPP" : "TEST"}:${attemptId}`,
        questionsAttempted: attempted,
        correctAnswers: correctCount,
        incorrectAnswers: incorrectCount,
        skippedQuestions: skipped,
        score,
        maxScore: null,
        accuracyPercent,
        isCompleted: true,
        metadata: { attemptId, testCode: attempt.test.code },
      });
    } catch (actErr) {
      console.error("Failed to record test/DPP learning activity:", actErr);
    }

    const { calculateAndStoreTestAnalysis } = await import("./analysis-engine");
    await calculateAndStoreTestAnalysis(attemptId);
  } catch (err) {
    console.error("Failed to generate TestAttemptAnalysis on submission:", err);
  }

  return prisma.attempt.findUnique({ where: { id: attemptId } });
}


/**
 * Automatically finalizes any IN_PROGRESS attempt whose deadline (startedAt + durationMin)
 * or schedule end time has passed.
 */
export async function autoFinalizeExpiredAttempts(testIds?: string[]) {
  const now = Date.now();
  const where: any = { status: "IN_PROGRESS" };
  if (testIds && testIds.length > 0) {
    where.testId = { in: testIds };
  }
  const inProgress = await prisma.attempt.findMany({
    where,
    include: {
      test: {
        select: {
          id: true,
          durationMin: true,
          batchSchedule: { select: { endsAt: true } },
        },
      },
    },
  });

  const expired = inProgress.filter((a) => {
    if (!a.test) return false;
    const durMs = (a.test.durationMin || 180) * 60 * 1000;
    const durationDeadline = new Date(a.startedAt).getTime() + durMs;
    const scheduleEnd = a.test.batchSchedule?.endsAt ? new Date(a.test.batchSchedule.endsAt).getTime() : Infinity;
    const deadline = Math.min(durationDeadline, scheduleEnd);
    return now > deadline;
  });

  await Promise.allSettled(expired.map((a) => finalizeAttempt(a.id, true)));
  return expired.length;
}
