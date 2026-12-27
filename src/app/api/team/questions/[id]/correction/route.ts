import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { applyQuestionCorrection, sameCorrectAnswer } from "@/lib/test-engine/question-corrections";
import { auditWriteConsistency } from "@/lib/questions/answer-consistency";
import { z } from "zod";

export const dynamic = "force-dynamic";

const correctionSchema = z.object({
  correctionType: z.enum(["answer_key_change", "statement_missing"]),
  reason: z.string().max(2000).optional(),
  // Required for answer_key_change: the new correct option key(s).
  newCorrectOptionIds: z.array(z.string().min(1).max(20)).min(1).optional(),
});

/**
 * §4.3 — Apply a correction to a question and retroactively re-score every
 * already-submitted attempt that contained it:
 *  - answer_key_change: writes the new key to all translations, records old→new,
 *    and re-scores affected attempts (a student who matches the new key gains
 *    the marks).
 *  - statement_missing: voids the question and awards full marks to everyone who
 *    had it.
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);

    const input = correctionSchema.parse(await request.json());

    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: { translations: true },
    });
    if (!question) return apiError("Question not found", 404);

    if (input.correctionType === "answer_key_change") {
      if (!input.newCorrectOptionIds?.length) {
        return apiError("newCorrectOptionIds is required for an answer-key change.", 400);
      }
      const primary =
        question.translations.find((t) => t.language?.toUpperCase() === "ENGLISH") ?? question.translations[0];
      const oldCorrect = primary?.correctOptionIds ?? null;

      if (sameCorrectAnswer(oldCorrect, input.newCorrectOptionIds)) {
        return apiError("The new answer key is the same as the current one.", 400);
      }

      // Apply the new key to every language so the stored question is consistent.
      await prisma.questionTranslation.updateMany({
        where: { questionId: params.id },
        data: { correctOptionIds: input.newCorrectOptionIds },
      });

      // If the NEW key now disagrees with a written solution, flag for review
      // (the admin may also need to update the solution). Never blocks the fix.
      const corrAudit = auditWriteConsistency({
        type: question.type,
        correctOptionIds: input.newCorrectOptionIds,
        translations: question.translations.map((t) => ({
          language: t.language,
          solution: t.solution,
          options: t.options,
        })),
      });
      if (corrAudit.flagged) {
        await prisma.question.update({ where: { id: params.id }, data: corrAudit.auditFields });
      }

      const result = await applyQuestionCorrection({
        questionId: params.id,
        correctionType: "answer_key_change",
        reason: input.reason,
        correctedById: session.user.id,
        oldCorrectAnswer: oldCorrect,
        newCorrectAnswer: input.newCorrectOptionIds,
      });

      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "QUESTION_ANSWER_KEY_CORRECTED",
          entityType: "Question",
          entityId: params.id,
          metadata: { oldCorrect, newCorrect: input.newCorrectOptionIds, affectedAttempts: result.affectedAttempts },
        },
      });

      return apiSuccess({ ...result, correctionType: "answer_key_change" });
    }

    // statement_missing — void the question, full marks to everyone who had it.
    const result = await applyQuestionCorrection({
      questionId: params.id,
      correctionType: "statement_missing",
      reason: input.reason,
      correctedById: session.user.id,
    });

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_VOIDED_STATEMENT_MISSING",
        entityType: "Question",
        entityId: params.id,
        metadata: { affectedAttempts: result.affectedAttempts },
      },
    });

    return apiSuccess({ ...result, correctionType: "statement_missing" });
  } catch (error) {
    return handleApiError(error);
  }
}
