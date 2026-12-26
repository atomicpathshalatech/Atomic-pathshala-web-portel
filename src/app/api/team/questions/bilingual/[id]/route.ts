import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { bilingualQuestionSchema } from "@/lib/validation/question-v2";
import { resolveSubjectChapterNames, legacyTagsToString } from "@/lib/questions/legacy";
import { validateBilingualAnswerKey } from "@/lib/questions/question-integrity";
import { assertAnswerConsistency } from "@/lib/questions/answer-consistency";
import { generateQuestionId } from "@/lib/questions/id-generator";
import { markTestAuditsOutdatedForQuestion } from "@/lib/test-audit/audit-engine";

function toOptionsJson(t: { optionA?: string; optionB?: string; optionC?: string; optionD?: string }) {
  const options: Record<string, string> = {};
  if (t.optionA) options.A = t.optionA;
  if (t.optionB) options.B = t.optionB;
  if (t.optionC) options.C = t.optionC;
  if (t.optionD) options.D = t.optionD;
  return options;
}

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    await requirePermission(session?.user?.id, PERMISSIONS.QUESTION_READ);

    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: {
        translations: true,
        assets: true,
        createdBy: { select: { id: true, name: true } },
        editedBy: { select: { id: true, name: true } },
        review1By: { select: { id: true, name: true } },
        review2By: { select: { id: true, name: true } },
      },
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

    const data = bilingualQuestionSchema.parse(await request.json());

    if (data.questionCode && data.questionCode !== existing.questionCode) {
      const dup = await prisma.question.findUnique({ where: { questionCode: data.questionCode } });
      if (dup) return apiError("This question code is already in use.", 409);
    }

    const { subject, chapter } = await resolveSubjectChapterNames(
      prisma,
      data.subjectId,
      data.chapterId || undefined
    );

    // F-06: reject an edit that would leave the two language versions marking
    // different options correct (or a key pointing at a missing option).
    const answerKeyCheck = validateBilingualAnswerKey(
      data.translations.map((t) => ({
        language: t.language,
        options: toOptionsJson(t),
        correctOptionIds: t.correctOptionIds,
      }))
    );
    if (!answerKeyCheck.ok) {
      return apiError(answerKeyCheck.error || "Inconsistent bilingual answer key.", 400);
    }

    // Module 5 — reject an edit where any language's written solution
    // confidently concludes a different option than that language's answer key.
    for (const t of data.translations) {
      if (!t.solution || !String(t.solution).trim()) continue;
      const consistency = assertAnswerConsistency({
        type: data.type,
        correctOptionIds: t.correctOptionIds,
        solution: t.solution,
        options: toOptionsJson(t),
      });
      if (!consistency.ok) {
        return apiError(
          `The ${t.language} solution concludes a different option than the correct answer. ${consistency.reason}`,
          400
        );
      }
    }

    const now = new Date();
    const currentVersion = existing.version || 1;

    const question = await prisma.$transaction(async (tx) => {
      // 1. Create Revision History Snapshot
      await tx.questionVersion.create({
        data: {
          questionId: existing.id,
          versionNumber: currentVersion,
          editedById: session.user.id,
          editedAt: now,
          reason: "Question content updated",
          changeType: "EDIT",
          snapshot: {
            subject: existing.subject,
            chapter: existing.chapter,
            topic: existing.topic,
            subTopic: existing.subTopic,
            difficulty: existing.difficulty,
            type: existing.type,
            questionCode: existing.questionCode,
            translations: existing.translations,
          },
        },
      });

      // 2. Upsert translations by language (never wipe all translations before
      // validating/writing the replacement set).
      for (const t of data.translations) {
        const normLang = t.language.toUpperCase();
        const existingLang = existing.translations.find(
          (et) => et.language.toUpperCase() === normLang
        );
        await tx.questionTranslation.upsert({
          where: {
            questionId_language: {
              questionId: params.id,
              language: existingLang?.language ?? normLang,
            },
          },
          create: {
            questionId: params.id,
            language: normLang,
            statement: t.statement,
            options: toOptionsJson(t),
            correctOptionIds: t.correctOptionIds,
            solution: t.solution || null,
          },
          update: {
            statement: t.statement,
            options: toOptionsJson(t),
            correctOptionIds: t.correctOptionIds,
            solution: t.solution || null,
          },
        });
      }

      // 3. Update Question with new version & reset review if published
      return tx.question.update({
        where: { id: params.id },
        data: {
          subject,
          chapter,
          topic: data.topic || null,
          subTopic: data.subTopic || null,
          category: data.category || null,
          pyqSource: data.pyqSource || null,
          questionCode: existing.questionCode || data.questionCode || (await generateQuestionId(prisma, subject)),
          type: data.type,
          difficulty: data.difficulty,
          tags: legacyTagsToString(data.tags),
          version: currentVersion + 1,
          editedById: session.user.id,
          editedAt: now,
          qcStatus: "UNREVIEWED",
          needsReaudit: true,
          ...(existing.isPublished
            ? {
                isPublished: false,
                status: "DRAFT",
                review1Status: null,
                review1ById: null,
                review1At: null,
                review2Status: null,
                review2ById: null,
                review2At: null,
              }
            : {}),
        },
        include: {
          translations: true,
          createdBy: { select: { id: true, name: true } },
          editedBy: { select: { id: true, name: true } },
        },
      });
    });

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_UPDATED_VERSIONED",
        entityType: "Question",
        entityId: question.id,
        metadata: { version: question.version },
      },
    });

    await markTestAuditsOutdatedForQuestion(question.id);
    return apiSuccess({ question });
  } catch (error) {
    return handleApiError(error);
  }
}
