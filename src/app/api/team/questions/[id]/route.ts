import { NextRequest } from "next/server";
import { BLOOM_LEVELS, IMPORTANCE_LEVELS, KEY_SKILLS, SOLVE_TIMES, pickChoice } from "@/lib/questions/classification-options";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { computeQuestionContentHash } from "@/lib/questions/content-hash";
import { hasNonEmptyStatement, normalizeTranslationLanguage, validateBilingualAnswerKey } from "@/lib/questions/question-integrity";
import { assertAnswerConsistency } from "@/lib/questions/answer-consistency";
import { markTestAuditsOutdatedForQuestion } from "@/lib/test-audit/audit-engine";

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    await requirePermission(session?.user?.id, PERMISSIONS.QUESTION_READ);

    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: { translations: true, assets: true },
    });
    if (!question) return apiError("Question not found", 404);

    return apiSuccess({ question });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);

    const existing = await prisma.question.findUnique({
      where: { id: params.id },
      include: { translations: true },
    });
    if (!existing) return apiError("Question not found", 404);

    const body = await request.json();
    const lang = normalizeTranslationLanguage(body.language || "ENGLISH");

    // Prepare Question level update
    const questionUpdateData: any = {
      editedById: session.user.id,
      editedAt: new Date(),
      lastHumanEditedAt: new Date(),
      lastHumanEditedById: session.user.id,
      needsReaudit: true, // Mark for AI re-audit on any human edit
    };

    if (body.subject) questionUpdateData.subject = body.subject;
    if (body.chapter) questionUpdateData.chapter = body.chapter;
    if (body.topic !== undefined) questionUpdateData.topic = body.topic;
    if (body.subTopic !== undefined) questionUpdateData.subTopic = body.subTopic;
    if (body.microConcept !== undefined) questionUpdateData.microConcept = body.microConcept;
    if (body.type) questionUpdateData.type = body.type;
    if (body.difficulty) questionUpdateData.difficulty = body.difficulty;
    if (body.examLevel) questionUpdateData.examLevel = body.examLevel;
    if (body.imageUrl !== undefined) questionUpdateData.imageUrl = body.imageUrl;

    // Teaching classification: one of the fixed choices, or empty to clear.
    const choiceFields = [
      ["bloomLevel", BLOOM_LEVELS],
      ["importance", IMPORTANCE_LEVELS],
      ["solveTime", SOLVE_TIMES],
      ["keySkill", KEY_SKILLS],
    ] as const;
    for (const [field, options] of choiceFields) {
      if (body[field] === undefined) continue;
      const picked = pickChoice(options, body[field]);
      if (!picked.ok) return apiError(`${field} must be one of: ${options.map((o) => o.value).join(", ")}`, 400);
      questionUpdateData[field] = picked.value;
    }

    // Translation level update — match the target language specifically (never
    // fall back to translations[0] from a different language) and never erase
    // an existing statement with an empty string.
    if (
      body.statement !== undefined ||
      body.options !== undefined ||
      body.correctOptionIds !== undefined ||
      body.solution !== undefined
    ) {
      const existingTarget = existing.translations.find(
        (t) => normalizeTranslationLanguage(t.language) === lang
      );
      const fallbackCorrectIds =
        existingTarget?.correctOptionIds ?? existing.translations[0]?.correctOptionIds ?? ["A"];

      if (body.statement !== undefined && !hasNonEmptyStatement(body.statement)) {
        return apiError("Question statement cannot be empty.", 400);
      }

      const resolvedStatement =
        body.statement !== undefined ? String(body.statement).trim() : existingTarget?.statement;

      if (!hasNonEmptyStatement(resolvedStatement)) {
        return apiError(
          `Cannot create or update ${lang} translation without a non-empty statement.`,
          400
        );
      }

      const resolvedSolution =
        body.solution !== undefined
          ? typeof body.solution === "string" && body.solution.trim() === ""
            ? null
            : body.solution
          : existingTarget?.solution ?? null;

      const translationPayload: any = {
        statement: resolvedStatement,
        options: body.options !== undefined ? body.options : existingTarget?.options ?? {},
        correctOptionIds: Array.isArray(body.correctOptionIds)
          ? body.correctOptionIds
          : body.correctOptionIds
            ? [String(body.correctOptionIds)]
            : fallbackCorrectIds,
        solution: resolvedSolution,
      };

      // F-06: a single-language edit must not make this language disagree with
      // the OTHER stored language about which option is correct. Project the
      // post-edit translation set and validate before writing.
      const projected = [
        ...existing.translations
          .filter((t) => normalizeTranslationLanguage(t.language) !== lang)
          .map((t) => ({
            language: t.language,
            options: t.options,
            correctOptionIds: t.correctOptionIds,
          })),
        { language: lang, options: translationPayload.options, correctOptionIds: translationPayload.correctOptionIds },
      ];
      const answerKeyCheck = validateBilingualAnswerKey(projected);
      if (!answerKeyCheck.ok) {
        return apiError(answerKeyCheck.error || "Inconsistent bilingual answer key.", 400);
      }

      // Module 5 — block an edit whose solution confidently concludes a
      // different option than the (edited) answer key for this language.
      const consistency = assertAnswerConsistency({
        type: (body.type ?? existing.type) as string | null | undefined,
        correctOptionIds: translationPayload.correctOptionIds,
        solution: translationPayload.solution,
        options: translationPayload.options,
      });
      if (!consistency.ok) {
        return apiError(
          `The solution concludes a different option than the correct answer. ${consistency.reason}`,
          400
        );
      }

      questionUpdateData.translations = {
        upsert: {
          where: {
            questionId_language: {
              questionId: params.id,
              language: existingTarget?.language ?? lang,
            },
          },
          create: {
            language: lang,
            ...translationPayload,
          },
          update: translationPayload,
        },
      };
    }

    const updated = await prisma.question.update({
      where: { id: params.id },
      data: questionUpdateData,
      include: { translations: true },
    });

    // Recompute content hash
    const primaryT =
      updated.translations.find((t) => t.language.toUpperCase() === lang) || updated.translations[0];

    const newHash = computeQuestionContentHash({
      statement: primaryT?.statement,
      options: primaryT?.options,
      correctOptionIds: primaryT?.correctOptionIds,
      solution: primaryT?.solution,
      imageUrl: updated.imageUrl,
      type: updated.type,
      difficulty: updated.difficulty,
      examLevel: updated.examLevel,
      subject: updated.subject,
      chapter: updated.chapter,
      topic: updated.topic,
      subTopic: updated.subTopic,
      microConcept: updated.microConcept,
    });

    await prisma.question.update({
      where: { id: params.id },
      data: {
        aiAuditHash: newHash,
        ...(newHash !== existing.aiAuditHash ? { qcStatus: "UNREVIEWED" } : {}),
      },
    });

    await markTestAuditsOutdatedForQuestion(params.id);

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_UPDATE",
        entityType: "Question",
        entityId: updated.id,
      },
    });

    return apiSuccess({ question: updated });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_DELETE);

    const existing = await prisma.question.findUnique({ where: { id: params.id } });
    if (!existing) return apiError("Question not found", 404);

    await prisma.question.delete({ where: { id: params.id } });

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_DELETE",
        entityType: "Question",
        entityId: params.id,
      },
    });

    return apiSuccess({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
