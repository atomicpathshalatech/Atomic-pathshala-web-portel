import "server-only";
import { prisma } from "@/lib/db";

/**
 * Question corrections (§4): when a question is fixed AFTER students have
 * already attempted it, the fix must flow back to every submitted attempt.
 *
 * Two kinds of correction:
 *  - "answer_key_change": the correct option(s) changed. Every affected attempt
 *    is re-scored against the current key — a student whose answer matches the
 *    new key gains the marks, one who matched only the old key loses them.
 *  - "statement_missing": the question itself was broken/unanswerable, so it is
 *    voided and EVERY student who had it is awarded its full marks as a bonus,
 *    regardless of what they picked.
 *
 * Both are idempotent: re-running a correction converges to the same scores and
 * never double-awards a bonus (AttemptBonusMark is unique per attempt+question).
 */

export type CorrectionType = "statement_missing" | "answer_key_change";

export type ScoringQuestion = {
  questionId: string;
  correctOptionIds: string[];
  type: string | null;
  correctMarks: number;
  negativeMarks: number;
};

/**
 * Pure scoring core (no DB): score an attempt against the current answer keys,
 * folding in bonus marks. A question with a bonus contributes exactly that
 * bonus (its normal right/wrong scoring is skipped) so "voided + full marks"
 * never stacks on top of normal marks. Unanswered, non-bonus questions score 0.
 * Injecting `isAnswerCorrect` keeps this hermetically testable.
 */
export function scoreAttempt(
  questions: ScoringQuestion[],
  answers: Record<string, string[]>,
  bonuses: Record<string, number>,
  isAnswerCorrect: (correct: string[], selected: string[], type: string | null) => boolean
): { score: number; isCorrectByQuestion: Record<string, boolean | null> } {
  let score = 0;
  const isCorrectByQuestion: Record<string, boolean | null> = {};

  for (const q of questions) {
    const bonus = bonuses[q.questionId];
    if (bonus !== undefined) {
      score += bonus;
      isCorrectByQuestion[q.questionId] = true;
      continue;
    }
    const selected = answers[q.questionId];
    if (!selected || selected.length === 0) {
      if (q.questionId in answers) isCorrectByQuestion[q.questionId] = null;
      continue;
    }
    const ok = isAnswerCorrect(q.correctOptionIds, selected, q.type);
    score += ok ? q.correctMarks : q.negativeMarks;
    isCorrectByQuestion[q.questionId] = ok;
  }

  return { score, isCorrectByQuestion };
}

/** Full (positive) marks a question is worth: its own override, else the
 * section default, else the test default, else 4. */
function fullMarks(
  marksOverride: number | null,
  sectionMarks: number | null,
  testCorrectMarks: number | null
): number {
  return marksOverride ?? sectionMarks ?? testCorrectMarks ?? 4;
}

/**
 * Re-score one attempt from scratch against the CURRENT answer keys, folding in
 * any bonus marks. A question that has a bonus for this attempt contributes
 * exactly its bonus (its normal right/wrong scoring is skipped — that is what
 * "voided + full marks" means), so bonuses never stack on top of normal marks.
 */
export async function recomputeAttemptScore(attemptId: string): Promise<number | null> {
  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      answers: true,
      bonusMarks: true,
      test: {
        include: {
          sections: {
            include: { questions: { include: { question: { include: { translations: true } } } } },
          },
        },
      },
    },
  });
  if (!attempt || !attempt.test) return null;

  const { extractCorrectOptionKeys, isAnswerCorrect } = await import("./answer-evaluator");

  // Build the pure scoring inputs from the loaded attempt.
  const questions: ScoringQuestion[] = [];
  for (const section of attempt.test.sections) {
    for (const sq of section.questions) {
      questions.push({
        questionId: sq.questionId,
        correctOptionIds: extractCorrectOptionKeys(sq.question as any),
        type: sq.question.type,
        correctMarks: fullMarks(sq.marksOverride, section.marksPerQuestion, attempt.test.correctMarks),
        negativeMarks: sq.negativeMarksOverride ?? section.negativeMarks ?? attempt.test.incorrectMarks ?? -1,
      });
    }
  }
  const answers: Record<string, string[]> = {};
  const answerIdByQ = new Map<string, string>();
  for (const a of attempt.answers) {
    answers[a.questionId] = Array.isArray(a.selectedOptionIds) ? (a.selectedOptionIds as string[]) : [];
    answerIdByQ.set(a.questionId, a.id);
  }
  const bonuses: Record<string, number> = {};
  for (const b of attempt.bonusMarks) bonuses[b.questionId] = b.bonusMarks;

  const { score, isCorrectByQuestion } = scoreAttempt(questions, answers, bonuses, (correct, selected, type) =>
    isAnswerCorrect(correct, selected, type ?? undefined)
  );

  const answerFlagUpdates = Object.entries(isCorrectByQuestion)
    .map(([qid, isCorrect]) => {
      const id = answerIdByQ.get(qid);
      return id ? { id, isCorrect } : null;
    })
    .filter((u): u is { id: string; isCorrect: boolean | null } => u !== null);

  await prisma.$transaction([
    ...answerFlagUpdates.map((u) =>
      prisma.attemptAnswer.update({ where: { id: u.id }, data: { isCorrect: u.isCorrect } })
    ),
    prisma.attempt.update({ where: { id: attemptId }, data: { score, recalculated: true } }),
  ]);

  // Refresh stored analytics (score, accuracy, ranks, per-question review).
  try {
    const { calculateAndStoreTestAnalysis } = await import("./analysis-engine");
    await calculateAndStoreTestAnalysis(attemptId);
  } catch (err) {
    console.error(`[question-corrections] analysis refresh failed for attempt ${attemptId}:`, err);
  }

  return score;
}

/** Every submitted/auto-submitted attempt (across all tests) whose test
 * contains this question. Used to find who a correction must reach. */
async function attemptsContainingQuestion(questionId: string) {
  return prisma.attempt.findMany({
    where: {
      status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
      test: { sections: { some: { questions: { some: { questionId } } } } },
    },
    select: {
      id: true,
      test: {
        select: {
          correctMarks: true,
          sections: {
            select: {
              marksPerQuestion: true,
              questions: { select: { questionId: true, marksOverride: true } },
            },
          },
        },
      },
    },
  });
}

export type ApplyCorrectionInput = {
  questionId: string;
  correctionType: CorrectionType;
  reason?: string | null;
  correctedById?: string | null;
  /** Previous / new correct option keys, for the audit record. */
  oldCorrectAnswer?: unknown;
  newCorrectAnswer?: unknown;
};

export type ApplyCorrectionResult = {
  correctionId: string;
  affectedAttempts: number;
};

/**
 * Record a correction and retroactively apply it to every already-submitted
 * attempt. Returns the correction id and how many attempts were affected.
 */
export async function applyQuestionCorrection(input: ApplyCorrectionInput): Promise<ApplyCorrectionResult> {
  const attempts = await attemptsContainingQuestion(input.questionId);

  // For a voided question, pre-stage a full-marks bonus on every affected
  // attempt BEFORE recomputing, so the recompute credits it. Idempotent via the
  // (attemptId, questionId) unique constraint.
  if (input.correctionType === "statement_missing") {
    for (const attempt of attempts) {
      if (!attempt.test) continue;
      let full = attempt.test.correctMarks ?? 4;
      for (const section of attempt.test.sections) {
        const sq = section.questions.find((q) => q.questionId === input.questionId);
        if (sq) {
          full = sq.marksOverride ?? section.marksPerQuestion ?? attempt.test.correctMarks ?? 4;
          break;
        }
      }
      await prisma.attemptBonusMark.upsert({
        where: { attemptId_questionId: { attemptId: attempt.id, questionId: input.questionId } },
        create: {
          attemptId: attempt.id,
          questionId: input.questionId,
          bonusMarks: full,
          reason: input.reason?.trim() || "Question statement was missing — full marks awarded.",
        },
        update: { bonusMarks: full },
      });
    }
  }

  // Re-score each affected attempt (bonuses now in place for voided questions).
  for (const attempt of attempts) {
    await recomputeAttemptScore(attempt.id);
  }

  const correction = await prisma.questionCorrection.create({
    data: {
      questionId: input.questionId,
      correctionType: input.correctionType,
      reason: input.reason?.trim() || null,
      correctedById: input.correctedById ?? null,
      oldCorrectAnswer: (input.oldCorrectAnswer ?? undefined) as any,
      newCorrectAnswer: (input.newCorrectAnswer ?? undefined) as any,
      affectedAttempts: attempts.length,
    },
  });

  return { correctionId: correction.id, affectedAttempts: attempts.length };
}

/** Shallow equality for two correct-option-key arrays (order-insensitive). */
export function sameCorrectAnswer(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) =>
    (Array.isArray(v) ? v.map((x) => String(x)) : v == null ? [] : [String(v)]).slice().sort();
  const x = norm(a);
  const y = norm(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}
