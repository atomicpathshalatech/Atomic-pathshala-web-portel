import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { withNewQuestionCode } from "@/lib/questions/create-with-code";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { generateQuestionId } from "@/lib/questions/id-generator";
import { analyzeQuestionSimilarity } from "@/lib/questions/similarity";
import { QuestionType, Difficulty } from "@prisma/client";
import { testStartedReason } from "@/lib/tests/scheduled-publish";
import { contentFingerprint, duplicateMessage, findInTest, testIdOfSection, withTestLock } from "@/lib/tests/test-question-guard";
import { importQuestionsToExercise } from "@/lib/exercises/exercise-service";
import { markTestAuditsOutdatedForQuestion } from "@/lib/test-audit/audit-engine";
import { assertAnswerConsistency, normalizeKeys } from "@/lib/questions/answer-consistency";

/**
 * Answer ↔ solution integrity for a write: returns the confident mismatches
 * (one per language) so the caller can FLAG the question NEEDS_REVIEW. This
 * never changes the stored answer — the administrator stays the final
 * authority; it only surfaces a contradiction for review.
 */
function answerSolutionIssues(
  type: unknown,
  correctOptionIds: unknown,
  langs: Array<{ language: string; solution: unknown; options: unknown }>
): Array<{ language: string; reason?: string; concluded: string[]; stored: string[] }> {
  const issues: Array<{ language: string; reason?: string; concluded: string[]; stored: string[] }> = [];
  for (const l of langs) {
    if (!l.solution || !String(l.solution).trim()) continue;
    const r = assertAnswerConsistency({
      type: typeof type === "string" ? type : undefined,
      correctOptionIds,
      solution: String(l.solution),
      options: l.options,
    });
    if (!r.ok) issues.push({ language: l.language, reason: r.reason, concluded: r.concluded, stored: r.stored });
  }
  return issues;
}

/**
 * "Add New Question" from an exercise (and its part): the saved question is
 * placed in that exercise straight away. Returns a note if it could not be.
 */
async function linkToExercise(questionId: string, exerciseId: unknown, sectionId: unknown, userId: string): Promise<string | null> {
  if (typeof exerciseId !== "string" || !exerciseId) return null;
  try {
    const res = await importQuestionsToExercise({
      exerciseId,
      rawInput: questionId,
      targetSectionId: typeof sectionId === "string" && sectionId ? sectionId : undefined,
      userId,
    });
    return res.importedCount + res.alreadyIncludedCount > 0 ? null : "The question was saved but could not be added to the exercise.";
  } catch (err) {
    return `The question was saved but could not be added to the exercise: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** A test's questions stop changing once it has started (or someone has taken it). */
async function testLockReason(testId: unknown, sectionId: unknown): Promise<string | null> {
  const resolvedTestId =
    (typeof testId === "string" && testId ? testId : null) ||
    (typeof sectionId === "string" && sectionId ? await testIdOfSection(prisma, sectionId) : null);

  if (!resolvedTestId) return null;

  const test = await prisma.test.findUnique({
    where: { id: resolvedTestId },
    select: {
      id: true,
      openTime: true,
      status: true,
      archived: true,
      _count: { select: { attempts: true } },
    },
  });

  return test ? testStartedReason(test) : null;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_READ);

    const { searchParams } = request.nextUrl;
    const query = searchParams.get("query")?.trim();
    const subject = searchParams.get("subject")?.trim();
    const chapter = searchParams.get("chapter")?.trim();
    const difficulty = searchParams.get("difficulty")?.trim();
    const type = searchParams.get("type")?.trim();
    const category = searchParams.get("category")?.trim();
    const source = searchParams.get("source")?.trim();
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get("limit") || "20", 10)));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (subject && subject !== "ALL") {
      where.subject = { equals: subject, mode: "insensitive" };
    }
    if (chapter) {
      where.chapter = { equals: chapter, mode: "insensitive" };
    }
    if (difficulty && difficulty !== "ALL") {
      where.difficulty = difficulty as Difficulty;
    }
    if (type && type !== "ALL") {
      where.type = type as QuestionType;
    }
    if (source === "ATOMIC_GURU" || category === "ATOMIC_GURU") {
      where.OR = [
        { category: { contains: "ATOMIC_GURU", mode: "insensitive" } },
        { tags: { contains: "ATOMIC_GURU", mode: "insensitive" } },
      ];
    } else if (source === "NCERT_HUB" || category === "NCERT_HUB" || source === "NCERT") {
      where.OR = [
        { category: { contains: "NCERT", mode: "insensitive" } },
        { tags: { contains: "NCERT", mode: "insensitive" } },
      ];
    } else if (category && category !== "ALL") {
      where.category = { contains: category, mode: "insensitive" };
    }

    if (query) {
      where.OR = [
        { questionCode: { contains: query, mode: "insensitive" } },
        { chapter: { contains: query, mode: "insensitive" } },
        { topic: { contains: query, mode: "insensitive" } },
        {
          translations: {
            some: {
              statement: { contains: query, mode: "insensitive" },
            },
          },
        },
      ];
    }

    // ?usable=1 — only reviewed & published questions (DPP / test pickers):
    // listing drafts there made "Attach" fail with "pending review".
    if (searchParams.get("usable") === "1") {
      const usable = { OR: [{ isPublished: true }, { status: "PUBLISHED" }] };
      where.AND = [...(Array.isArray(where.AND) ? where.AND : []), usable];
    }

    const [questions, total] = await Promise.all([
      prisma.question.findMany({
        where,
        include: {
          translations: true,
          createdBy: { select: { name: true, email: true } },
          _count: {
            select: { sectionLinks: true, dppLinks: true },
          },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.question.count({ where }),
    ]);

    return apiSuccess({
      questions,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

function mapQuestionType(typeStr?: string): QuestionType {
  if (!typeStr) return QuestionType.SINGLE_CORRECT;
  const upper = typeStr.toUpperCase();
  if (upper.includes("MULTI") && upper.includes("CORRECT")) return QuestionType.MULTIPLE_CORRECT;
  if (upper.includes("INTEGER")) return QuestionType.INTEGER;
  if (upper.includes("NUMERICAL")) return QuestionType.NUMERICAL;
  if (upper.includes("STATEMENT")) return QuestionType.STATEMENT_BASED;
  if (upper.includes("MATCH")) return QuestionType.MATCH_COLUMN;
  if (upper.includes("ASSERTION")) return QuestionType.ASSERTION_REASON;
  if (upper in QuestionType) return upper as QuestionType;
  return QuestionType.SINGLE_CORRECT;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_CREATE);

    const body = await request.json();
    const {
      subject,
      chapter,
      topic,
      subTopic,
      type = "SINGLE_CORRECT",
      difficulty = "MEDIUM",
      statementEn,
      statementHi,
      optionsEn = {},
      optionsHi = {},
      correctOptionIds,
      correctAnswer,
      solutionEn,
      solutionHi,
      tags = [],
      category,
      pyqExam,
      pyqYear,
      pyqMonth,
      pyqQuestionNumber,
      pyqSource,
      figureUrl,
      referenceImageUrl,
      solutionImageUrl,
      camDrawData,
      isPublished = true,
      dppId,
      testId: bodyTestId,
      testSectionId,
      exerciseId,
      exerciseSectionId,
      order,
      slotNumber,
    } = body;

    let formattedPyqSource = pyqSource?.trim() || null;
    if (pyqExam) {
      const qNum = pyqQuestionNumber?.trim() || "Question 01";
      if (pyqExam === "NEET") {
        formattedPyqSource = `NEET ${pyqYear || ""} — ${qNum}`.replace("  —", " —");
      } else if (pyqExam === "JEE_MAINS") {
        formattedPyqSource = `JEE Main ${pyqYear || ""}${pyqMonth ? ` — ${pyqMonth}` : ""} — ${qNum}`.replace("  —", " —");
      } else if (pyqExam === "JEE_ADVANCED") {
        formattedPyqSource = `JEE Advanced ${pyqYear || ""} — ${qNum}`.replace("  —", " —");
      }
    }

    const resolvedCorrectOptionIds = Array.isArray(correctAnswer)
      ? correctAnswer
      : Array.isArray(correctOptionIds)
      ? correctOptionIds
      : [correctAnswer || correctOptionIds || "A"];

    if (!subject?.trim()) {
      return apiError("Subject is required.", 400);
    }
    if (!statementEn?.trim() && !statementHi?.trim()) {
      return apiError("At least one language statement is required.", 400);
    }
    const testLocked = await testLockReason(bodyTestId, testSectionId);
    if (testLocked) return apiError(testLocked, 409);

    // A test holds each question once: the same question saved again (into
    // another slot or section) is refused. Checked again under a lock when
    // the question is linked, for two saves at the same moment.
    const fingerprint = contentFingerprint(statementEn?.trim() ? statementEn : statementHi, statementEn?.trim() ? optionsEn : optionsHi);
    const testId = bodyTestId || (await testIdOfSection(prisma, testSectionId));
    const slot = typeof order === "number" && order > 0 ? order : typeof slotNumber === "number" && slotNumber > 0 ? slotNumber : null;
    if (testId) {
      const dup = await findInTest(prisma, testId, { fingerprint, exceptSlot: slot ? { sectionId: testSectionId, order: slot } : null });
      if (dup) return apiError(duplicateMessage(dup), 409);
    }

    // 1. Concurrency-Safe 8-Digit Question ID Generation
    const firstQuestionCode = await generateQuestionId(prisma, subject);

    // 2. Similarity & Duplicate Analysis
    const simReport = await analyzeQuestionSimilarity(prisma, {
      statementEn,
      statementHi,
      subject,
      chapter,
      topic,
      optionsEn,
      optionsHi,
    });

    const tagsString = Array.isArray(tags) ? tags.join(", ") : (tags || "");

    // 3. Build translations array. Use the RESOLVED answer (from correctAnswer
    // OR correctOptionIds) so a caller that sends only one of the two never
    // loses the correct answer to an undefined field.
    const translationsData: any[] = [];
    if (statementEn?.trim()) {
      translationsData.push({
        language: "ENGLISH",
        statement: statementEn.trim(),
        options: optionsEn,
        correctOptionIds: resolvedCorrectOptionIds,
        solution: solutionEn?.trim() || null,
      });
    }
    if (statementHi?.trim()) {
      translationsData.push({
        language: "HINDI",
        statement: statementHi.trim(),
        options: optionsHi,
        correctOptionIds: resolvedCorrectOptionIds,
        solution: solutionHi?.trim() || null,
      });
    }

    // Answer ↔ solution consistency: a confident contradiction is FLAGGED for
    // review (never blocks, never rewrites the answer). New questions already
    // go in as REVIEW_1/unpublished; this also marks aiAuditStatus so the
    // mismatch is visible in the review queue.
    const createIssues = answerSolutionIssues(type, resolvedCorrectOptionIds, translationsData);
    const createFlagged = createIssues.length > 0;

    // 4. Create Master Question Record (Always created as UNDER REVIEW / DRAFT)
    const question = await withNewQuestionCode(subject, (questionCode) => prisma.question.create({
      data: {
        subject: subject.trim(),
        chapter: chapter?.trim() || null,
        topic: topic?.trim() || null,
        subTopic: subTopic?.trim() || null,
        type: mapQuestionType(type),
        difficulty: difficulty as Difficulty,
        imageUrl: figureUrl?.trim() || null, // STRICTLY for genuine question figure/diagram
        referenceImageUrl: referenceImageUrl?.trim() || null, // Editor-only reference image
        camDrawData: camDrawData || null, // Canonical CamDraw Vector document
        category: category?.trim() || null,
        pyqExam: pyqExam?.trim() || null,
        pyqYear: pyqYear ? parseInt(String(pyqYear), 10) || null : null,
        pyqMonth: pyqMonth?.trim() || null,
        pyqQuestionNumber: pyqQuestionNumber?.trim() || null,
        pyqSource: formattedPyqSource,
        questionCode,
        contentFingerprint: fingerprint,
        solution: solutionEn?.trim() || solutionHi?.trim() || null,
        tags: tagsString,
        status: "REVIEW_1", // Enforce Centralized Question Review pipeline
        isPublished: false, // Never automatically published on creation
        ...(createFlagged
          ? {
              aiAuditStatus: "NEEDS_REVIEW",
              aiAuditIssues: { answerSolutionMismatch: createIssues },
              aiAuditedAt: new Date(),
            }
          : {}),
        createdById: session.user.id,
        publishedById: null,
        publishedAt: null,
        translations: {
          create: translationsData,
        },
        versions: {
          create: {
            versionNumber: 1,
            editedById: session.user.id,
            changeType: "CREATE",
            snapshot: {
              statementEn,
              statementHi,
              optionsEn,
              optionsHi,
              correctOptionIds: resolvedCorrectOptionIds,
              solutionEn,
              solutionHi,
              subject,
              chapter,
              topic,
              referenceImageUrl,
              solutionImageUrl,
            },
          },
        },
      },
      include: {
        translations: true,
        createdBy: { select: { name: true, email: true } },
      },
    }), firstQuestionCode);
    const questionCode = question.questionCode;

    // 4.1 Persist Permanent Reference & Solution Assets if provided
    if (referenceImageUrl?.trim()) {
      await prisma.questionAsset.create({
        data: {
          questionId: question.id,
          type: "REFERENCE",
          storageKey: `ref-${question.id}`,
          publicUrl: referenceImageUrl.trim(),
          originalName: `question-reference-${questionCode}.png`,
          mimeType: "image/png",
          sizeBytes: referenceImageUrl.length,
          createdById: session.user.id,
        },
      }).catch((e) => console.warn("[Question Asset] Reference create warning:", e));
    }

    if (solutionImageUrl?.trim()) {
      await prisma.questionAsset.create({
        data: {
          questionId: question.id,
          type: "SOLUTION",
          storageKey: `sol-${question.id}`,
          publicUrl: solutionImageUrl.trim(),
          originalName: `solution-reference-${questionCode}.png`,
          mimeType: "image/png",
          sizeBytes: solutionImageUrl.length,
          createdById: session.user.id,
        },
      }).catch((e) => console.warn("[Question Asset] Solution create warning:", e));
    }

    let dppQuestion = null;
    let sectionQuestion = null;

    // 5. Link to DPP if requested
    if (dppId) {
      const dppCount = await prisma.dppQuestion.count({ where: { dppId } });
      dppQuestion = await prisma.dppQuestion.create({
        data: {
          dppId,
          questionId: question.id,
          order: dppCount + 1,
        },
      });
      // Increment question usage count
      await prisma.question.update({
        where: { id: question.id },
        data: { usageCount: { increment: 1 } },
      });
    }

    // 6. Link to Test Section if requested
    if (testSectionId && testId) {
      const linked = await withTestLock(prisma, testId, async (tx) => {
        const targetSecOrder =
          typeof order === "number" && order > 0
            ? order
            : typeof slotNumber === "number" && slotNumber > 0
            ? slotNumber
            : null;

        let resolvedOrder = targetSecOrder;
        if (!resolvedOrder) {
          const maxAgg = await tx.sectionQuestion.aggregate({
            where: { sectionId: testSectionId },
            _max: { order: true },
          });
          resolvedOrder = (maxAgg._max.order ?? 0) + 1;
        }

        // Same check as above, now that no other save can link at the same time.
        const dup = await findInTest(tx, testId, { fingerprint, exceptQuestionId: question.id, exceptSlot: { sectionId: testSectionId, order: resolvedOrder } });
        if (dup) return { dup };

        const existingAtSlot = await tx.sectionQuestion.findUnique({
          where: {
            sectionId_order: {
              sectionId: testSectionId,
              order: resolvedOrder,
            },
          },
        });

        if (existingAtSlot) {
          if (existingAtSlot.questionId === question.id) {
            return { link: existingAtSlot };
          }
          if (!targetSecOrder) {
            const maxAgg = await tx.sectionQuestion.aggregate({
              where: { sectionId: testSectionId },
              _max: { order: true },
            });
            resolvedOrder = (maxAgg._max.order ?? 0) + 1;
            return {
              link: await tx.sectionQuestion.create({
                data: {
                  testId,
                  sectionId: testSectionId,
                  questionId: question.id,
                  order: resolvedOrder,
                },
              }),
            };
          }
          if (testId) {
            const existingInTest = await tx.sectionQuestion.findFirst({
              where: { testId, questionId: question.id },
            });
            if (existingInTest && existingInTest.id !== existingAtSlot.id) {
              await tx.sectionQuestion.delete({ where: { id: existingInTest.id } });
            }
          }
          return { link: await tx.sectionQuestion.update({
            where: { id: existingAtSlot.id },
            data: {
              questionId: question.id,
              testId: testId ?? existingAtSlot.testId,
            },
          }) };
        }
        if (testId) {
          const existingInTest = await tx.sectionQuestion.findFirst({
            where: { testId, questionId: question.id },
          });
          if (existingInTest) {
            await tx.sectionQuestion.delete({ where: { id: existingInTest.id } });
          }
        }
        return { link: await tx.sectionQuestion.upsert({
            where: {
              sectionId_questionId: {
                sectionId: testSectionId,
                questionId: question.id,
              },
            },
            update: {
              order: resolvedOrder,
              testId: testId ?? undefined,
            },
            create: {
              testId,
              sectionId: testSectionId,
              questionId: question.id,
              order: resolvedOrder,
            },
          }) };
      });
      if ("dup" in linked && linked.dup) {
        // Saved twice at the same moment: this copy goes.
        await prisma.question.delete({ where: { id: question.id } }).catch(() => {});
        return apiError(duplicateMessage(linked.dup), 409);
      }
      sectionQuestion = "link" in linked ? linked.link : null;

      await prisma.question.update({
        where: { id: question.id },
        data: { usageCount: { increment: 1 } },
      });
    }

    const exerciseNote = await linkToExercise(question.id, exerciseId, exerciseSectionId, session.user.id);

    // 7. Audit Log
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_ENGINE_CREATE",
        entityType: "Question",
        entityId: question.id,
        metadata: {
          questionCode,
          subject,
          chapter,
          highestSimilarity: simReport.highestScore,
          dppId: dppId || null,
          testSectionId: testSectionId || null,
        },
      },
    });

    return apiSuccess(
      {
        question,
        dppQuestion,
        sectionQuestion,
        similarityReport: simReport,
        exerciseNote,
      },
      201
    );
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);

    const body = await request.json();
    const {
      questionId,
      subject,
      chapter,
      topic,
      subTopic,
      type = "SINGLE_CORRECT",
      difficulty = "MEDIUM",
      category,
      pyqExam,
      pyqYear,
      pyqMonth,
      pyqQuestionNumber,
      pyqSource,
      statementEn,
      statementHi,
      optionsEn,
      optionsHi,
      correctAnswer,
      solutionEn,
      solutionHi,
      figureUrl,
      referenceImageUrl,
      solutionImageUrl,
      camDrawData,
      tags = [],
      dppId,
      testId: bodyTestId,
      testSectionId,
      exerciseId,
      exerciseSectionId,
      order,
      slotNumber,
    } = body;

    if (!questionId) {
      return apiError("questionId is required for editing a question.", 400);
    }

    const existing = await prisma.question.findUnique({
      where: { id: questionId },
      include: { translations: true },
    });
    if (!existing) return apiError("Question not found.", 404);
    const testLocked = await testLockReason(bodyTestId, testSectionId);
    if (testLocked) return apiError(testLocked, 409);

    // A test holds each question once — checked before anything is saved:
    // not this question in another section, nor the same question (its
    // statement + options after this edit) under another id.
    const testId = bodyTestId || (await testIdOfSection(prisma, testSectionId));
    if (testId) {
      const en = existing.translations.find((t) => t.language === "ENGLISH");
      const hi = existing.translations.find((t) => t.language === "HINDI");
      const enStatement = statementEn !== undefined ? statementEn : en?.statement;
      const fingerprint = enStatement?.trim()
        ? contentFingerprint(enStatement, optionsEn !== undefined ? optionsEn : en?.options)
        : contentFingerprint(statementHi !== undefined ? statementHi : hi?.statement, optionsHi !== undefined ? optionsHi : hi?.options);
      const slot = typeof order === "number" && order > 0 ? order : typeof slotNumber === "number" && slotNumber > 0 ? slotNumber : null;
      const dup = await findInTest(prisma, testId, {
        questionId,
        fingerprint,
        movingWithin: testSectionId,
        exceptSlot: slot ? { sectionId: testSectionId, order: slot } : null,
      });
      if (dup) return apiError(duplicateMessage(dup), 409);
    }

    const targetExam = pyqExam !== undefined ? (pyqExam ? pyqExam.trim() : null) : existing.pyqExam;
    const targetYear = pyqYear !== undefined ? (pyqYear ? parseInt(String(pyqYear), 10) || null : null) : existing.pyqYear;
    const targetMonth = pyqMonth !== undefined ? (pyqMonth ? pyqMonth.trim() : null) : existing.pyqMonth;
    const targetQNum = pyqQuestionNumber !== undefined ? (pyqQuestionNumber ? pyqQuestionNumber.trim() : null) : existing.pyqQuestionNumber;

    let formattedPyqSource = pyqSource !== undefined ? (pyqSource ? pyqSource.trim() : null) : existing.pyqSource;
    if (targetExam) {
      const qNum = targetQNum || "Question 01";
      if (targetExam === "NEET") {
        formattedPyqSource = `NEET ${targetYear || ""} — ${qNum}`.replace("  —", " —");
      } else if (targetExam === "JEE_MAINS") {
        formattedPyqSource = `JEE Main ${targetYear || ""}${targetMonth ? ` — ${targetMonth}` : ""} — ${qNum}`.replace("  —", " —");
      } else if (targetExam === "JEE_ADVANCED") {
        formattedPyqSource = `JEE Advanced ${targetYear || ""} — ${qNum}`.replace("  —", " —");
      }
    }

    // ANSWER INTEGRITY: preserve the stored answer when an edit does not resend
    // it — NEVER reset to "A". Only an edit that actually carries a new answer
    // changes the correct option. (The old `[correctAnswer || "A"]` silently
    // flipped the verified answer to A whenever the field was absent.)
    const incomingAnswer =
      correctAnswer !== undefined &&
      correctAnswer !== null &&
      !(Array.isArray(correctAnswer) && correctAnswer.length === 0);
    const resolvedCorrectOptionIds: unknown = incomingAnswer
      ? Array.isArray(correctAnswer)
        ? correctAnswer
        : [correctAnswer]
      : null;
    const tagsString = Array.isArray(tags) ? tags.join(", ") : (tags || "");

    const existingEn = existing.translations.find(
      (t) => t.language.toUpperCase() === "ENGLISH" || t.language.toUpperCase() === "EN"
    );
    const existingHi = existing.translations.find(
      (t) => t.language.toUpperCase() === "HINDI" || t.language.toUpperCase() === "HI"
    );

    // When a brand-new translation must be created and this edit carries no
    // answer, fall back to the question's existing answer (other language),
    // not a hardcoded "A".
    const answerForNewTranslation: unknown =
      resolvedCorrectOptionIds ??
      (existingEn?.correctOptionIds as unknown) ??
      (existingHi?.correctOptionIds as unknown) ??
      [];

    // 1. Upsert English translation if present (never overwrite existing statement with empty string)
    if (statementEn?.trim()) {
      await prisma.questionTranslation.upsert({
        where: {
          questionId_language: { questionId, language: existingEn?.language ?? "ENGLISH" },
        },
        create: {
          questionId,
          language: "ENGLISH",
          statement: statementEn.trim(),
          options: optionsEn || {},
          correctOptionIds: answerForNewTranslation as any,
          solution: solutionEn?.trim() || null,
        },
        update: {
          statement: statementEn.trim(),
          options: optionsEn || existingEn?.options || {},
          ...(incomingAnswer ? { correctOptionIds: resolvedCorrectOptionIds as any } : {}),
          solution: solutionEn !== undefined ? solutionEn?.trim() || null : existingEn?.solution ?? null,
        },
      });
    } else if (existingEn && (optionsEn !== undefined || solutionEn !== undefined || incomingAnswer)) {
      await prisma.questionTranslation.update({
        where: { id: existingEn.id },
        data: {
          ...(optionsEn !== undefined ? { options: optionsEn } : {}),
          ...(incomingAnswer ? { correctOptionIds: resolvedCorrectOptionIds as any } : {}),
          ...(solutionEn !== undefined ? { solution: solutionEn?.trim() || null } : {}),
        },
      });
    }

    // 2. Upsert Hindi translation if present (never overwrite existing statement with empty string)
    if (statementHi?.trim()) {
      await prisma.questionTranslation.upsert({
        where: {
          questionId_language: { questionId, language: existingHi?.language ?? "HINDI" },
        },
        create: {
          questionId,
          language: "HINDI",
          statement: statementHi.trim(),
          options: optionsHi || {},
          correctOptionIds: answerForNewTranslation as any,
          solution: solutionHi?.trim() || null,
        },
        update: {
          statement: statementHi.trim(),
          options: optionsHi || existingHi?.options || {},
          ...(incomingAnswer ? { correctOptionIds: resolvedCorrectOptionIds as any } : {}),
          solution: solutionHi !== undefined ? solutionHi?.trim() || null : existingHi?.solution ?? null,
        },
      });
    } else if (existingHi && (optionsHi !== undefined || solutionHi !== undefined || incomingAnswer)) {
      await prisma.questionTranslation.update({
        where: { id: existingHi.id },
        data: {
          ...(optionsHi !== undefined ? { options: optionsHi } : {}),
          ...(incomingAnswer ? { correctOptionIds: resolvedCorrectOptionIds as any } : {}),
          ...(solutionHi !== undefined ? { solution: solutionHi?.trim() || null } : {}),
        },
      });
    }

    // Effective final answer + per-language solution/options AFTER this edit,
    // for the integrity check and the answer-change audit trail.
    const effAnswer: unknown = resolvedCorrectOptionIds ?? (existingEn?.correctOptionIds as unknown) ?? (existingHi?.correctOptionIds as unknown) ?? [];
    const effSolutionEn = solutionEn !== undefined ? (solutionEn?.trim() || null) : (existingEn?.solution ?? null);
    const effSolutionHi = solutionHi !== undefined ? (solutionHi?.trim() || null) : (existingHi?.solution ?? null);
    const effOptionsEn = optionsEn !== undefined ? optionsEn : (existingEn?.options as unknown);
    const effOptionsHi = optionsHi !== undefined ? optionsHi : (existingHi?.options as unknown);

    // Answer ↔ solution consistency — FLAG only (admin stays final authority).
    const putIssues = answerSolutionIssues(type, effAnswer, [
      { language: "ENGLISH", solution: effSolutionEn, options: effOptionsEn },
      { language: "HINDI", solution: effSolutionHi, options: effOptionsHi },
    ]);
    const putFlagged = putIssues.length > 0;

    // Answer-change audit trail: did THIS edit change the verified answer?
    const prevAnswerKeys = normalizeKeys(
      (existingEn?.correctOptionIds as unknown) ?? (existingHi?.correctOptionIds as unknown)
    );
    const newAnswerKeys = normalizeKeys(effAnswer);
    const answerChanged = incomingAnswer && prevAnswerKeys.join("|") !== newAnswerKeys.join("|");

    // 3. Update master question
    const updated = await prisma.question.update({
      where: { id: questionId },
      data: {
        subject: subject ? subject.trim() : existing.subject,
        chapter: chapter !== undefined ? chapter?.trim() || null : existing.chapter,
        topic: topic !== undefined ? topic?.trim() || null : existing.topic,
        subTopic: subTopic !== undefined ? subTopic?.trim() || null : existing.subTopic,
        type: mapQuestionType(type),
        difficulty: difficulty as Difficulty,
        category: category !== undefined ? category?.trim() || null : existing.category,
        pyqExam: targetExam,
        pyqYear: targetYear,
        pyqMonth: targetMonth,
        pyqQuestionNumber: targetQNum,
        pyqSource: formattedPyqSource,
        solution: solutionEn?.trim() || solutionHi?.trim() || existing.solution,
        imageUrl: figureUrl !== undefined ? (figureUrl?.trim() || null) : existing.imageUrl,
        referenceImageUrl: referenceImageUrl !== undefined ? (referenceImageUrl?.trim() || null) : (existing as any).referenceImageUrl,
        camDrawData: camDrawData !== undefined ? (camDrawData || null) : (existing as any).camDrawData,
        tags: tagsString || existing.tags,
        version: { increment: 1 },
        editedById: session.user.id,
        editedAt: new Date(),
        qcStatus: "UNREVIEWED",
        needsReaudit: true,
        ...(putFlagged
          ? {
              aiAuditStatus: "NEEDS_REVIEW",
              aiAuditIssues: { answerSolutionMismatch: putIssues },
              aiAuditedAt: new Date(),
            }
          : {}),
        versions: {
          create: {
            versionNumber: existing.version + 1,
            editedById: session.user.id,
            changeType: "EDIT",
            snapshot: {
              statementEn,
              statementHi,
              optionsEn,
              optionsHi,
              correctOptionIds: effAnswer as any,
              solutionEn,
              solutionHi,
              subject,
              chapter,
              topic,
              referenceImageUrl,
              solutionImageUrl,
            },
          },
        },
      },
      include: {
        translations: true,
        assets: true,
        createdBy: { select: { name: true, email: true } },
      },
    });

    // Keep a REFERENCE QuestionAsset row in sync on edit
    const referenceUrlForAsset = (referenceImageUrl?.trim() || "") as string;
    if (referenceImageUrl !== undefined) {
      if (referenceUrlForAsset) {
        const existingRefAsset = await prisma.questionAsset.findFirst({
          where: { questionId, type: "REFERENCE" },
        });
        if (existingRefAsset) {
          await prisma.questionAsset
            .update({
              where: { id: existingRefAsset.id },
              data: { publicUrl: referenceUrlForAsset, sizeBytes: referenceUrlForAsset.length },
            })
            .catch((e) => console.warn("[Question Asset] Reference update warning:", e));
        } else {
          await prisma.questionAsset
            .create({
              data: {
                questionId,
                type: "REFERENCE",
                storageKey: `ref-${questionId}`,
                publicUrl: referenceUrlForAsset,
                originalName: `question-reference-${updated.questionCode}.png`,
                mimeType: "image/png",
                sizeBytes: referenceUrlForAsset.length,
                createdById: session.user.id,
              },
            })
            .catch((e) => console.warn("[Question Asset] Reference create warning:", e));
        }
      } else {
        await prisma.questionAsset
          .deleteMany({ where: { questionId, type: "REFERENCE" } })
          .catch((e) => console.warn("[Question Asset] Reference delete warning:", e));
      }
    }

    if (solutionImageUrl !== undefined) {
      if (solutionImageUrl?.trim()) {
        const existingSolAsset = await prisma.questionAsset.findFirst({
          where: { questionId, type: "SOLUTION" },
        });
        if (existingSolAsset) {
          await prisma.questionAsset.update({
            where: { id: existingSolAsset.id },
            data: { publicUrl: solutionImageUrl.trim(), sizeBytes: solutionImageUrl.length },
          }).catch((e) => console.warn("[Question Asset] Solution update warning:", e));
        } else {
          await prisma.questionAsset.create({
            data: {
              questionId,
              type: "SOLUTION",
              storageKey: `sol-${questionId}`,
              publicUrl: solutionImageUrl.trim(),
              originalName: `solution-reference-${updated.questionCode}.png`,
              mimeType: "image/png",
              sizeBytes: solutionImageUrl.length,
              createdById: session.user.id,
            },
          }).catch((e) => console.warn("[Question Asset] Solution create warning:", e));
        }
      } else {
        await prisma.questionAsset.deleteMany({
          where: { questionId, type: "SOLUTION" },
        }).catch((e) => console.warn("[Question Asset] Solution delete warning:", e));
      }
    }

    let sectionQuestion = null;
    let dppQuestion = null;

    // Link to Test Section if requested
    if (testSectionId) {
      const sec = await prisma.section.findUnique({ where: { id: testSectionId }, select: { testId: true } });
      const targetTestId = bodyTestId || testId || sec?.testId;
      const targetSecOrder =
        typeof order === "number" && order > 0
          ? order
          : typeof slotNumber === "number" && slotNumber > 0
          ? slotNumber
          : null;

      let resolvedOrder = targetSecOrder;
      if (!resolvedOrder) {
        const maxAgg = await prisma.sectionQuestion.aggregate({
          where: { sectionId: testSectionId },
          _max: { order: true },
        });
        resolvedOrder = (maxAgg._max.order ?? 0) + 1;
      }
      const finalOrder = resolvedOrder;

      // Check if slot order is already occupied in this section
      const existingAtSlot = await prisma.sectionQuestion.findUnique({
        where: {
          sectionId_order: {
            sectionId: testSectionId,
            order: finalOrder,
          },
        },
      });

      // Check if this question is already linked in this section
      const existingQuestionSecLink = await prisma.sectionQuestion.findFirst({
        where: {
          sectionId: testSectionId,
          questionId,
        },
      });

      if (existingAtSlot && existingAtSlot.questionId !== questionId) {
        if (!targetSecOrder) {
          // No explicit slot targeted: do not overwrite existing! Append at max + 1
          const maxAgg = await prisma.sectionQuestion.aggregate({
            where: { sectionId: testSectionId },
            _max: { order: true },
          });
          const appendOrder = (maxAgg._max.order ?? 0) + 1;
          sectionQuestion = await prisma.sectionQuestion.create({
            data: {
              testId: targetTestId,
              sectionId: testSectionId,
              questionId,
              order: appendOrder,
            },
          });
        } else {
          // If this question had another link in the test, remove it first to avoid collision
          if (targetTestId) {
            const existingInTest = await prisma.sectionQuestion.findFirst({
              where: { testId: targetTestId, questionId },
            });
            if (existingInTest && existingInTest.id !== existingAtSlot.id) {
              await prisma.sectionQuestion.delete({ where: { id: existingInTest.id } }).catch(() => null);
            }
          }
          sectionQuestion = await prisma.sectionQuestion.update({
            where: { id: existingAtSlot.id },
            data: { questionId, testId: targetTestId ?? existingAtSlot.testId },
          });
        }
      } else if (existingAtSlot) {
        sectionQuestion = await prisma.sectionQuestion.update({
          where: { id: existingAtSlot.id },
          data: { testId: targetTestId ?? existingAtSlot.testId },
        });
      } else if (existingQuestionSecLink) {
        sectionQuestion = await prisma.sectionQuestion.update({
          where: { id: existingQuestionSecLink.id },
          data: { order: finalOrder, testId: targetTestId ?? existingQuestionSecLink.testId },
        });
      } else {
        if (targetTestId) {
          const existingInTest = await prisma.sectionQuestion.findFirst({
            where: { testId: targetTestId, questionId },
          });
          if (existingInTest) {
            await prisma.sectionQuestion.delete({ where: { id: existingInTest.id } }).catch(() => null);
          }
        }
        sectionQuestion = await prisma.sectionQuestion.upsert({
          where: {
            sectionId_questionId: {
              sectionId: testSectionId,
              questionId,
            },
          },
          update: { order: finalOrder, testId: targetTestId },
          create: {
            testId: targetTestId,
            sectionId: testSectionId,
            questionId,
            order: finalOrder,
          },
        });
        await prisma.question.update({
          where: { id: questionId },
          data: { usageCount: { increment: 1 } },
        });
      }
    }

    // Link to DPP if requested and not yet linked
    if (dppId) {
      const existingDppLink = await prisma.dppQuestion.findFirst({
        where: { dppId, questionId },
      });
      if (!existingDppLink) {
        const dppCount = await prisma.dppQuestion.count({ where: { dppId } });
        dppQuestion = await prisma.dppQuestion.create({
          data: {
            dppId,
            questionId,
            order: dppCount + 1,
          },
        });
        await prisma.question.update({
          where: { id: questionId },
          data: { usageCount: { increment: 1 } },
        });
      } else {
        dppQuestion = existingDppLink;
      }
    }

    // 4. Audit Log
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: answerChanged ? "QUESTION_ANSWER_CHANGED" : "QUESTION_ENGINE_UPDATE",
        entityType: "Question",
        entityId: questionId,
        metadata: {
          questionCode: updated.questionCode,
          subject: updated.subject,
          chapter: updated.chapter,
          version: updated.version,
          testSectionId: testSectionId || null,
          dppId: dppId || null,
          // Answer-integrity audit trail (who/when come from userId + createdAt).
          answerChanged,
          ...(answerChanged ? { previousAnswer: prevAnswerKeys, newAnswer: newAnswerKeys } : {}),
          answerSolutionFlagged: putFlagged,
        },
      },
    });

    await markTestAuditsOutdatedForQuestion(questionId);
    const exerciseNote = await linkToExercise(questionId, exerciseId, exerciseSectionId, session.user.id);
    return apiSuccess({ question: updated, sectionQuestion, dppQuestion, exerciseNote });
  } catch (error) {
    return handleApiError(error);
  }
}