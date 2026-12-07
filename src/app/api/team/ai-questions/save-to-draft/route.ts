import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { QuestionType, Difficulty } from "@prisma/client";
import { withNewQuestionCode } from "@/lib/questions/create-with-code";
import { createQuestion } from "@/lib/questions/question-management-service";
import { TYPE_FORMATS, bankTypeOf } from "@/lib/ai-question-engine/type-formats";

function mapQuestionTypeToPrisma(typeStr: string): QuestionType {
  // Generator types are all answered by choosing an option (a "Numerical value" question is a calculation MCQ).
  if (TYPE_FORMATS[typeStr]) return QuestionType[bankTypeOf(typeStr)];
  const upper = typeStr.toUpperCase();
  if (upper.includes("MULTI") && upper.includes("CORRECT")) return QuestionType.MULTIPLE_CORRECT;
  if (upper.includes("INTEGER")) return QuestionType.INTEGER;
  if (upper.includes("NUMERICAL")) return QuestionType.NUMERICAL;
  if (upper.includes("STATEMENT")) return QuestionType.STATEMENT_BASED;
  if (upper.includes("MATCH")) return QuestionType.MATCH_COLUMN;
  if (upper.includes("ASSERTION")) return QuestionType.ASSERTION_REASON;
  return QuestionType.SINGLE_CORRECT;
}

function mapDifficultyToPrisma(diffStr: string): Difficulty {
  const upper = diffStr.toUpperCase();
  if (upper === "EASY") return Difficulty.EASY;
  if (upper === "HARD" || upper === "ULTRA") return Difficulty.HARD;
  return Difficulty.MEDIUM;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_CREATE);

    const body = await request.json();
    const { questionIds, submitToReview = false } = body;

    const ids: string[] = Array.isArray(questionIds)
      ? questionIds
      : body.questionId
      ? [body.questionId]
      : [];

    if (ids.length === 0) {
      return apiError("At least one questionId is required.", 400);
    }

    const aiQuestions = await prisma.aiGeneratedQuestion.findMany({
      where: { id: { in: ids } },
      include: { batch: true },
    });

    if (aiQuestions.length === 0) {
      return apiError("No matching generated questions found.", 404);
    }

    const savedIds: string[] = [];
    let newlyCreated = 0;
    const now = new Date();

    for (const aiQ of aiQuestions) {
      // Already in the Question Bank (the generator drafts it automatically) —
      // reuse that row instead of creating a second copy of the same question.
      if (aiQ.draftQuestionId) {
        const existing = await prisma.question.findUnique({ where: { id: aiQ.draftQuestionId }, select: { id: true, status: true } });
        if (existing) {
          if (submitToReview && existing.status === "DRAFT") {
            await prisma.question.update({ where: { id: existing.id }, data: { status: "REVIEW_1", review1Status: "PENDING" } });
          }
          if (!aiQ.isSavedToDraft) {
            await prisma.aiGeneratedQuestion.update({ where: { id: aiQ.id }, data: { isSavedToDraft: true, savedAt: now } });
          }
          savedIds.push(existing.id);
          continue;
        }
      }

      // Build translation records
      const translations: any[] = [];
      const optionsEn = (aiQ.optionsEn as Record<string, string>) || {};
      const optionsHi = (aiQ.optionsHi as Record<string, string>) || {};

      if (aiQ.statementEn?.trim()) {
        translations.push({
          language: "ENGLISH",
          statement: aiQ.statementEn.trim(),
          options: optionsEn,
          correctOptionIds: aiQ.correctAnswer,
          solution: aiQ.solutionEn || null,
        });
      }

      if (aiQ.statementHi?.trim()) {
        translations.push({
          language: "HINDI",
          statement: aiQ.statementHi.trim(),
          options: optionsHi,
          correctOptionIds: aiQ.correctAnswer,
          solution: aiQ.solutionHi || null,
        });
      }

      if (translations.length === 0) {
        return apiError(
          `Cannot save AI question ${aiQ.id}: question statement is empty in both English and Hindi.`,
          400
        );
      }

      // Generation method for category filter
      const method = aiQ.batch.method === "PDF" ? "PDF" : "AI";
      const category = `AI_GENERATED:${method}`;
      const status = submitToReview ? "REVIEW_1" : "DRAFT";
      const review1Status = submitToReview ? "PENDING" : null;

      const tags = [
        "AI_GENERATED",
        `METHOD_${method}`,
        aiQ.batch.batchCode,
        aiQ.questionType,
        aiQ.difficulty,
      ].join(", ");

      // Create canonical Question row in Question Bank
      const createdQuestion = (await createQuestion(
        {
          subject: aiQ.subject,
          chapter: aiQ.chapter,
          topic: aiQ.topic,
          subTopic: aiQ.subTopic || null,
          type: mapQuestionTypeToPrisma(aiQ.questionType),
          difficulty: mapDifficultyToPrisma(aiQ.difficulty),
          imageUrl: aiQ.imageUrl || null,
          category,
          pyqSource: aiQ.pyqStyle === "STANDARD" ? null : aiQ.pyqStyle,
          solution: aiQ.solutionEn || aiQ.solutionHi || null,
          tags,
          status,
          review1Status,
          isPublished: false, // Never auto-published
          createdById: session.user.id,
        },
        translations,
        {
          versions: {
            create: {
              versionNumber: 1,
              editedById: session.user.id,
              changeType: "AI_GENERATED_IMPORT",
              snapshot: {
                aiQuestionId: aiQ.id,
                batchCode: aiQ.batch.batchCode,
                method,
                qualityScore: aiQ.qualityScore,
                validationReport: aiQ.validationReport,
              },
            },
          },
          auditUserId: session.user.id,
          sourceLabel: category,
        }
      )).question;

      // Update AI generated question pointer
      await prisma.aiGeneratedQuestion.update({
        where: { id: aiQ.id },
        data: {
          isSavedToDraft: true,
          draftQuestionId: createdQuestion.id,
          savedAt: now,
        },
      });

      // Link any QuestionReviewAudit to the newly created canonical Question
      await prisma.questionReviewAudit.updateMany({
        where: { generatedQId: aiQ.id },
        data: {
          questionId: createdQuestion.id,
          questionCode: createdQuestion.questionCode,
        },
      }).catch(() => {});

      savedIds.push(createdQuestion.id);
      newlyCreated++;
    }

    // Increment batch savedDraftCount
    if (aiQuestions[0]?.batchId) {
      await prisma.aiGenerationBatch.update({
        where: { id: aiQuestions[0].batchId },
        data: {
          // Only new rows — reused auto-drafts were already counted by the generator.
          savedDraftCount: { increment: newlyCreated },
        },
      });
    }

    // Audit log
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: submitToReview ? "AI_QUESTIONS_SUBMITTED_TO_REVIEW" : "AI_QUESTIONS_SAVED_TO_DRAFT",
        entityType: "Question",
        metadata: {
          count: savedIds.length,
          savedQuestionIds: savedIds,
          submitToReview,
        },
      },
    });

    return apiSuccess({
      savedCount: savedIds.length,
      questionIds: savedIds,
      status: submitToReview ? "REVIEW_1" : "DRAFT",
    });
  } catch (error) {
    return handleApiError(error);
  }
}
