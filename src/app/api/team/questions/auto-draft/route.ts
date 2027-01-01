import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { withNewQuestionCode } from "@/lib/questions/create-with-code";
import { createQuestion } from "@/lib/questions/question-management-service";
import { auditWriteConsistency } from "@/lib/questions/answer-consistency";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { generateQuestionId } from "@/lib/questions/id-generator";
import { QuestionType, Difficulty } from "@prisma/client";
import { normalizeQuestionStatement } from "@/lib/questions/structure-parser";

function mapQuestionType(typeStr?: string): QuestionType {
  if (!typeStr) return QuestionType.SINGLE_CORRECT;
  const upper = typeStr.toUpperCase();
  if (upper.includes("MULTI") && upper.includes("CORRECT")) return QuestionType.MULTIPLE_CORRECT;
  if (upper.includes("INTEGER")) return QuestionType.INTEGER;
  if (upper.includes("NUMERICAL")) return QuestionType.NUMERICAL;
  if (upper.includes("STATEMENT")) return QuestionType.STATEMENT_BASED;
  if (upper.includes("MATCH")) return QuestionType.MATCH_COLUMN;
  if (upper.includes("ASSERTION")) return QuestionType.ASSERTION_REASON;
  return QuestionType.SINGLE_CORRECT;
}

function mapDifficulty(diffStr?: string): Difficulty {
  if (!diffStr) return Difficulty.MEDIUM;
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
    const {
      existingQuestionId,
      statementEn = "",
      statementHi = "",
      optionsEn = {},
      optionsHi = {},
      correctAnswer = ["A"],
      solutionEn = "",
      solutionHi = "",
      subject = "Biology",
      chapter = "",
      topic = "",
      subTopic = "",
      difficulty = "MEDIUM",
      type = "SINGLE_CORRECT",
      figureUrl,
      referenceImageUrl,
      solutionImageUrl,
      source = "DIRECT_OCR",
      tags = "",
      testId: bodyTestId,
      testSectionId,
      order,
      slotNumber,
    } = body;

    // Drafts may be saved without an answer; never silently default to "A" (Problem 2).
    const resolvedCorrect = Array.isArray(correctAnswer)
      ? correctAnswer.map((c: any) => String(c).toUpperCase()).filter(Boolean)
      : correctAnswer
      ? [String(correctAnswer).toUpperCase()]
      : [];

    const optEn = optionsEn || {};
    const optHi = optionsHi || {};
    const refImg = figureUrl || referenceImageUrl || null;
    const solImg = solutionImageUrl || null;

    // Structural normalization to prevent options leaking into statement or flattening
    const normEn = normalizeQuestionStatement(statementEn, type, optEn);
    const resolvedStatementEn = normEn.cleanStatement;
    const resolvedOptEn = { ...optEn, ...(normEn.cleanOptions || {}) };
    const detectedType = normEn.detectedType || type;

    let resolvedStatementHi = statementHi;
    let resolvedOptHi = optHi;
    if (statementHi) {
      const normHi = normalizeQuestionStatement(statementHi, detectedType, optHi);
      resolvedStatementHi = normHi.cleanStatement;
      resolvedOptHi = { ...optHi, ...(normHi.cleanOptions || {}) };
    }

    // 1. UPDATE EXISTING DRAFT IF ID PROVIDED
    if (existingQuestionId) {
      const existing = await prisma.question.findUnique({
        where: { id: existingQuestionId },
        include: { translations: true },
      });

      if (existing) {
        // Never wipe existing translations unconditionally. Upsert only languages
        // that have a non-empty statement, preserving existing statements otherwise.
        if (resolvedStatementEn.trim()) {
          const existingEn = existing.translations.find(
            (t) => t.language.toUpperCase() === "ENGLISH" || t.language.toUpperCase() === "EN"
          );
          await prisma.questionTranslation.upsert({
            where: {
              questionId_language: {
                questionId: existing.id,
                language: existingEn?.language ?? "ENGLISH",
              },
            },
            create: {
              questionId: existing.id,
              language: "ENGLISH",
              statement: resolvedStatementEn.trim(),
              options: resolvedOptEn,
              correctOptionIds: resolvedCorrect,
              solution: solutionEn.trim() || null,
            },
            update: {
              statement: resolvedStatementEn.trim(),
              options: resolvedOptEn,
              correctOptionIds: resolvedCorrect,
              solution: solutionEn.trim() || existingEn?.solution || null,
            },
          });
        }
        if (resolvedStatementHi.trim()) {
          const existingHi = existing.translations.find(
            (t) => t.language.toUpperCase() === "HINDI" || t.language.toUpperCase() === "HI"
          );
          await prisma.questionTranslation.upsert({
            where: {
              questionId_language: {
                questionId: existing.id,
                language: existingHi?.language ?? "HINDI",
              },
            },
            create: {
              questionId: existing.id,
              language: "HINDI",
              statement: resolvedStatementHi.trim(),
              options: resolvedOptHi,
              correctOptionIds: resolvedCorrect,
              solution: solutionHi.trim() || null,
            },
            update: {
              statement: resolvedStatementHi.trim(),
              options: resolvedOptHi,
              correctOptionIds: resolvedCorrect,
              solution: solutionHi.trim() || existingHi?.solution || null,
            },
          });
        }

        const draftAudit = auditWriteConsistency({
          type: detectedType,
          correctOptionIds: resolvedCorrect,
          translations: [
            { language: "ENGLISH", solution: solutionEn, options: resolvedOptEn },
            { language: "HINDI", solution: solutionHi, options: resolvedOptHi },
          ],
        });
        const updated = await prisma.question.update({
          where: { id: existing.id },
          data: {
            subject: subject.trim() || existing.subject,
            chapter: chapter.trim() || existing.chapter,
            topic: topic.trim() || existing.topic,
            subTopic: subTopic.trim() || existing.subTopic,
            type: mapQuestionType(detectedType),
            difficulty: mapDifficulty(difficulty),
            ...draftAudit.auditFields,
            referenceImageUrl: refImg || existing.referenceImageUrl,
            imageUrl: figureUrl && figureUrl !== referenceImageUrl ? figureUrl : existing.imageUrl,
            solution: solutionEn.trim() || solutionHi.trim() || existing.solution,
            status: "DRAFT",
            editedById: session.user.id,
            editedAt: new Date(),
          },
        });

        if (solImg) {
          const existingSolAsset = await prisma.questionAsset.findFirst({
            where: { questionId: existing.id, type: "SOLUTION" },
          });
          if (existingSolAsset) {
            await prisma.questionAsset.update({
              where: { id: existingSolAsset.id },
              data: { publicUrl: solImg, sizeBytes: solImg.length },
            }).catch(() => null);
          } else {
            await prisma.questionAsset.create({
              data: {
                questionId: existing.id,
                type: "SOLUTION",
                storageKey: `sol-${existing.id}`,
                publicUrl: solImg,
                originalName: `solution-ref-${updated.questionCode}.png`,
                mimeType: "image/png",
                sizeBytes: solImg.length,
                createdById: session.user.id,
              },
            }).catch(() => null);
          }
        }

        if (testSectionId) {
          try {
            const sec = await prisma.section.findUnique({ where: { id: testSectionId }, select: { testId: true } });
            const targetTestId = bodyTestId || (sec?.testId ?? null);
            const resolvedOrder =
              typeof order === "number" && order > 0
                ? order
                : typeof slotNumber === "number" && slotNumber > 0
                ? slotNumber
                : null;
            if (resolvedOrder) {
              const existingAtSlot = await prisma.sectionQuestion.findUnique({
                where: {
                  sectionId_order: {
                    sectionId: testSectionId,
                    order: resolvedOrder,
                  },
                },
              });
              if (existingAtSlot) {
                if (existingAtSlot.questionId !== updated.id) {
                  if (targetTestId) {
                    const existingInTest = await prisma.sectionQuestion.findFirst({
                      where: { testId: targetTestId, questionId: updated.id },
                    });
                    if (existingInTest && existingInTest.id !== existingAtSlot.id) {
                      await prisma.sectionQuestion.delete({ where: { id: existingInTest.id } }).catch(() => null);
                    }
                  }
                  await prisma.sectionQuestion.update({
                    where: { id: existingAtSlot.id },
                    data: { questionId: updated.id, testId: targetTestId ?? existingAtSlot.testId },
                  });
                } else if (!existingAtSlot.testId && targetTestId) {
                  await prisma.sectionQuestion.update({
                    where: { id: existingAtSlot.id },
                    data: { testId: targetTestId },
                  });
                }
              } else {
                if (targetTestId) {
                  const existingInTest = await prisma.sectionQuestion.findFirst({
                    where: { testId: targetTestId, questionId: updated.id },
                  });
                  if (existingInTest) {
                    await prisma.sectionQuestion.delete({ where: { id: existingInTest.id } }).catch(() => null);
                  }
                }
                await prisma.sectionQuestion.upsert({
                  where: {
                    sectionId_questionId: {
                      sectionId: testSectionId,
                      questionId: updated.id,
                    },
                  },
                  update: { order: resolvedOrder, testId: targetTestId },
                  create: {
                    testId: targetTestId,
                    sectionId: testSectionId,
                    questionId: updated.id,
                    order: resolvedOrder,
                  },
                });
              }
            }
          } catch (linkErr) {
            console.warn("[auto-draft] Link section question warning:", linkErr);
          }
        }

        return apiSuccess({
          questionId: updated.id,
          questionCode: updated.questionCode,
          isUpdated: true,
        });
      }
    }

    // 2. CREATE NEW AUTO-SAVED DRAFT
    const firstQuestionCode = await generateQuestionId(prisma as any, subject);
    const categoryName = `AI_DRAFT:${source.toUpperCase()}`;
    const autoTags = ["AI_AUTO_DRAFT", `SOURCE_${source.toUpperCase()}`, tags].filter(Boolean).join(", ");

    const translationsToCreate: any[] = [];
    if (resolvedStatementEn.trim()) {
      translationsToCreate.push({
        language: "ENGLISH",
        statement: resolvedStatementEn.trim(),
        options: resolvedOptEn,
        correctOptionIds: resolvedCorrect,
        solution: solutionEn.trim() || null,
      });
    }
    if (resolvedStatementHi.trim()) {
      translationsToCreate.push({
        language: "HINDI",
        statement: resolvedStatementHi.trim(),
        options: resolvedOptHi,
        correctOptionIds: resolvedCorrect,
        solution: solutionHi.trim() || null,
      });
    }
    if (translationsToCreate.length === 0) {
      return apiError(
        "At least one non-empty question statement (English or Hindi) is required to create a draft.",
        400
      );
    }

    const created = (await createQuestion(
      {
        questionCode: firstQuestionCode,
        subject: subject.trim() || "Biology",
        chapter: chapter.trim() || "General",
        topic: topic.trim() || "Core Concept",
        subTopic: subTopic.trim() || null,
        type: mapQuestionType(detectedType),
        difficulty: mapDifficulty(difficulty),
        category: categoryName,
        status: "DRAFT",
        isPublished: false,
        referenceImageUrl: refImg,
        imageUrl: figureUrl && figureUrl !== referenceImageUrl ? figureUrl : null,
        solution: solutionEn.trim() || solutionHi.trim() || null,
        tags: autoTags,
        createdById: session.user.id,
      },
      translationsToCreate,
      {
        versions: {
          create: {
            versionNumber: 1,
            editedById: session.user.id,
            changeType: "CREATE",
            snapshot: {
              source,
              statementEn,
              statementHi,
              optionsEn: optEn,
              optionsHi: optHi,
              correctAnswer: resolvedCorrect,
              solutionEn,
              solutionHi,
              subject,
              chapter,
              topic,
            },
          },
        },
        auditUserId: session.user.id,
        sourceLabel: categoryName,
      }
    )).question;
    const questionCode = created.questionCode;

    if (refImg) {
      await prisma.questionAsset.create({
        data: {
          questionId: created.id,
          type: "REFERENCE",
          storageKey: `ref-${created.id}`,
          publicUrl: refImg,
          originalName: `question-ref-${questionCode}.png`,
          mimeType: "image/png",
          sizeBytes: refImg.length,
          createdById: session.user.id,
        },
      }).catch(() => null);
    }

    if (solImg) {
      await prisma.questionAsset.create({
        data: {
          questionId: created.id,
          type: "SOLUTION",
          storageKey: `sol-${created.id}`,
          publicUrl: solImg,
          originalName: `solution-ref-${questionCode}.png`,
          mimeType: "image/png",
          sizeBytes: solImg.length,
          createdById: session.user.id,
        },
      }).catch(() => null);
    }

    if (testSectionId) {
      try {
        const sec = await prisma.section.findUnique({ where: { id: testSectionId }, select: { testId: true } });
        const targetTestId = bodyTestId || (sec?.testId ?? null);
        const resolvedOrder =
          typeof order === "number" && order > 0
            ? order
            : typeof slotNumber === "number" && slotNumber > 0
            ? slotNumber
            : null;
        if (resolvedOrder) {
          const existingAtSlot = await prisma.sectionQuestion.findUnique({
            where: {
              sectionId_order: {
                sectionId: testSectionId,
                order: resolvedOrder,
              },
            },
          });
          if (existingAtSlot) {
            if (existingAtSlot.questionId !== created.id) {
              if (targetTestId) {
                const existingInTest = await prisma.sectionQuestion.findFirst({
                  where: { testId: targetTestId, questionId: created.id },
                });
                if (existingInTest && existingInTest.id !== existingAtSlot.id) {
                  await prisma.sectionQuestion.delete({ where: { id: existingInTest.id } }).catch(() => null);
                }
              }
              await prisma.sectionQuestion.update({
                where: { id: existingAtSlot.id },
                data: { questionId: created.id, testId: targetTestId ?? existingAtSlot.testId },
              });
            } else if (!existingAtSlot.testId && targetTestId) {
              await prisma.sectionQuestion.update({
                where: { id: existingAtSlot.id },
                data: { testId: targetTestId },
              });
            }
          } else {
            if (targetTestId) {
              const existingInTest = await prisma.sectionQuestion.findFirst({
                where: { testId: targetTestId, questionId: created.id },
              });
              if (existingInTest) {
                await prisma.sectionQuestion.delete({ where: { id: existingInTest.id } }).catch(() => null);
              }
            }
            await prisma.sectionQuestion.upsert({
              where: {
                sectionId_questionId: {
                  sectionId: testSectionId,
                  questionId: created.id,
                },
              },
              update: { order: resolvedOrder, testId: targetTestId },
              create: {
                testId: targetTestId,
                sectionId: testSectionId,
                questionId: created.id,
                order: resolvedOrder,
              },
            });
          }
        }
      } catch (linkErr) {
        console.warn("[auto-draft] Link created question to section warning:", linkErr);
      }
    }

    return apiSuccess({
      questionId: created.id,
      questionCode: created.questionCode,
      isCreated: true,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
