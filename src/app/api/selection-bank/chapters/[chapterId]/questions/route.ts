import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { parseAndCleanQuestionIds } from "@/lib/selection-bank/selection-bank-service";
import { auditWriteConsistency } from "@/lib/questions/answer-consistency";

export async function POST(
  req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canCreate = await hasPermission(session.user.id, PERMISSIONS.QUESTION_CREATE);
  const canImport = await hasPermission(session.user.id, PERMISSIONS.QUESTION_IMPORT);
  if (!canCreate && !canImport) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json();

    // 1. Duplicate an existing SelectionBankQuestion entry (clones Question + Translations as DRAFT)
    if (body.duplicateFromEntryId) {
      const sourceEntry = await prisma.selectionBankQuestion.findUnique({
        where: { id: String(body.duplicateFromEntryId), chapterId: params.chapterId },
        include: { question: { include: { translations: true } } },
      });
      if (!sourceEntry) {
        return NextResponse.json({ error: "Source entry not found" }, { status: 404 });
      }
      const clonedQ = await prisma.question.create({
        data: {
          subject: sourceEntry.question.subject,
          chapter: sourceEntry.question.chapter,
          topic: sourceEntry.question.topic,
          subTopic: sourceEntry.question.subTopic,
          type: sourceEntry.question.type,
          difficulty: sourceEntry.question.difficulty,
          imageUrl: sourceEntry.question.imageUrl,
          solution: sourceEntry.question.solution,
          status: "DRAFT",
          createdById: session.user.id,
          translations: {
            create: sourceEntry.question.translations.map((t) => ({
              language: t.language,
              statement: `${t.statement} (Copy)`,
              options: t.options as any,
              correctOptionIds: t.correctOptionIds as any,
              solution: t.solution,
            })),
          },
        },
      });
      const maxOrder = await prisma.selectionBankQuestion.aggregate({
        where: { chapterId: params.chapterId, topicId: sourceEntry.topicId },
        _max: { order: true },
      });
      const clonedEntry = await prisma.selectionBankQuestion.create({
        data: {
          chapterId: params.chapterId,
          topicId: sourceEntry.topicId,
          subtopicId: sourceEntry.subtopicId,
          questionId: clonedQ.id,
          order: (maxOrder._max.order ?? 0) + 1,
          referenceType: sourceEntry.referenceType,
          examName: sourceEntry.examName,
          examYear: sourceEntry.examYear,
          sourceBook: sourceEntry.sourceBook,
          chapterRef: sourceEntry.chapterRef,
          topicRef: sourceEntry.topicRef,
          pageNumber: sourceEntry.pageNumber,
          questionNumber: sourceEntry.questionNumber,
          sourceUrl: sourceEntry.sourceUrl,
          additionalDetails: sourceEntry.additionalDetails,
          additionalReferences: sourceEntry.additionalReferences as any,
          verificationStatus: "DRAFT",
          createdById: session.user.id,
        },
      });
      return NextResponse.json({ success: true, entry: clonedEntry }, { status: 201 });
    }

    const topicId = String(body.topicId || "");
    if (!topicId) {
      return NextResponse.json({ error: "topicId is required" }, { status: 400 });
    }

    const topic = await prisma.selectionBankTopic.findFirst({
      where: { id: topicId, chapterId: params.chapterId },
    });
    if (!topic) {
      return NextResponse.json({ error: "Topic not found in this chapter" }, { status: 404 });
    }

    const subtopicId = body.subtopicId ? String(body.subtopicId) : null;
    const referenceType = String(body.referenceType || "NCERT");
    const examName = body.examName ? String(body.examName).trim() : null;
    const examYear = body.examYear ? String(body.examYear).trim() : null;
    const sourceBook = body.sourceBook ? String(body.sourceBook).trim() : null;
    const chapterRef = body.chapterRef ? String(body.chapterRef).trim() : null;
    const topicRef = body.topicRef ? String(body.topicRef).trim() : null;
    const pageNumber = body.pageNumber ? String(body.pageNumber).trim() : null;
    const questionNumber = body.questionNumber ? String(body.questionNumber).trim() : null;
    const sourceUrl = body.sourceUrl ? String(body.sourceUrl).trim() : null;
    const additionalDetails = body.additionalDetails ? String(body.additionalDetails).trim() : null;
    const additionalReferences = Array.isArray(body.additionalReferences) ? body.additionalReferences : undefined;
    // Never auto-verify imported questions
    const verificationStatus =
      body.verificationStatus === "DRAFT" ? "DRAFT" : "PENDING_VERIFICATION";

    const maxOrder = await prisma.selectionBankQuestion.aggregate({
      where: { chapterId: params.chapterId, topicId },
      _max: { order: true },
    });
    let nextOrder = (maxOrder._max.order ?? 0) + 1;

    // 2. If reviewedItems are provided with edited EN/HI content, apply edits to translations before linking
    if (Array.isArray(body.reviewedItems) && body.reviewedItems.length > 0) {
      const created = [];
      let skipped = 0;
      for (const item of body.reviewedItems) {
        const qId = String(item.questionId || "");
        if (!qId) continue;

        if (item.enStatement !== undefined && String(item.enStatement).trim() !== "") {
          await prisma.questionTranslation.upsert({
            where: { questionId_language: { questionId: qId, language: "ENGLISH" } },
            update: {
              statement: String(item.enStatement).trim(),
              ...(item.enOptions ? { options: item.enOptions } : {}),
              ...(item.correctOptionIds ? { correctOptionIds: item.correctOptionIds } : {}),
              ...(item.enSolution !== undefined ? { solution: item.enSolution } : {}),
            },
            create: {
              questionId: qId,
              language: "ENGLISH",
              statement: String(item.enStatement).trim(),
              options: item.enOptions || {},
              correctOptionIds: item.correctOptionIds || [],
              solution: item.enSolution || null,
            },
          });
        }
        if (item.hiStatement !== undefined && String(item.hiStatement).trim() !== "") {
          await prisma.questionTranslation.upsert({
            where: { questionId_language: { questionId: qId, language: "HINDI" } },
            update: {
              statement: String(item.hiStatement).trim(),
              ...(item.hiOptions ? { options: item.hiOptions } : {}),
              ...(item.correctOptionIds ? { correctOptionIds: item.correctOptionIds } : {}),
              ...(item.hiSolution !== undefined ? { solution: item.hiSolution } : {}),
            },
            create: {
              questionId: qId,
              language: "HINDI",
              statement: String(item.hiStatement).trim(),
              options: item.hiOptions || {},
              correctOptionIds: item.correctOptionIds || [],
              solution: item.hiSolution || null,
            },
          });
        }

        // Shared answer↔solution gate on any edited content (flag only).
        const sbAudit = auditWriteConsistency({
          correctOptionIds: item.correctOptionIds,
          translations: [
            { language: "ENGLISH", solution: item.enSolution, options: item.enOptions },
            { language: "HINDI", solution: item.hiSolution, options: item.hiOptions },
          ],
        });
        if (sbAudit.flagged) {
          await prisma.question.update({ where: { id: qId }, data: sbAudit.auditFields }).catch(() => {});
        }

        const existing = await prisma.selectionBankQuestion.findUnique({
          where: { chapterId_questionId: { chapterId: params.chapterId, questionId: qId } },
        });
        if (existing) {
          skipped++;
          continue;
        }
        const row = await prisma.selectionBankQuestion.create({
          data: {
            chapterId: params.chapterId,
            topicId: item.topicId || topicId,
            subtopicId: item.subtopicId || subtopicId,
            questionId: qId,
            order: nextOrder++,
            referenceType: item.referenceType || referenceType,
            examName: item.examName ?? examName,
            examYear: item.examYear ?? examYear,
            sourceBook: item.sourceBook ?? sourceBook,
            chapterRef: item.chapterRef ?? chapterRef,
            topicRef: item.topicRef ?? topicRef,
            pageNumber: item.pageNumber ?? pageNumber,
            questionNumber: item.questionNumber ?? questionNumber,
            sourceUrl: item.sourceUrl ?? sourceUrl,
            additionalDetails: item.additionalDetails ?? additionalDetails,
            additionalReferences,
            verificationStatus,
            createdById: session.user.id,
          },
        });
        created.push(row);
      }
      return NextResponse.json(
        { success: true, addedCount: created.length, skippedCount: skipped, entries: created },
        { status: 201 }
      );
    }

    // 3. Standard link by questionIds / questionId / rawIds
    let targetQuestionIds: string[] = [];
    if (Array.isArray(body.questionIds)) {
      targetQuestionIds = body.questionIds.map((id: unknown) => String(id).trim()).filter(Boolean);
    } else if (body.questionId) {
      targetQuestionIds = [String(body.questionId).trim()];
    } else if (body.rawIds) {
      const tokens = await parseAndCleanQuestionIds(String(body.rawIds));
      if (tokens.length > 0) {
        const matched = await prisma.question.findMany({
          where: {
            OR: [{ id: { in: tokens } }, { questionCode: { in: tokens } }],
          },
          select: { id: true },
        });
        targetQuestionIds = matched.map((m) => m.id);
      }
    }

    if (targetQuestionIds.length === 0) {
      return NextResponse.json({ error: "No matching questions found" }, { status: 400 });
    }

    const created = [];
    let skipped = 0;
    for (const qId of targetQuestionIds) {
      const existing = await prisma.selectionBankQuestion.findUnique({
        where: { chapterId_questionId: { chapterId: params.chapterId, questionId: qId } },
      });
      if (existing) {
        skipped++;
        continue;
      }
      const row = await prisma.selectionBankQuestion.create({
        data: {
          chapterId: params.chapterId,
          topicId,
          subtopicId,
          questionId: qId,
          order: nextOrder++,
          referenceType,
          examName,
          examYear,
          sourceBook,
          chapterRef,
          topicRef,
          pageNumber,
          questionNumber,
          sourceUrl,
          additionalDetails,
          additionalReferences,
          verificationStatus,
          createdById: session.user.id,
        },
      });
      created.push(row);
    }

    return NextResponse.json(
      { success: true, addedCount: created.length, skippedCount: skipped, entries: created },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add questions" },
      { status: 400 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();

    // Bulk actions
    if (body.bulkAction && Array.isArray(body.entryIds) && body.entryIds.length > 0) {
      const entryIds = body.entryIds.map((id: unknown) => String(id));
      const action = String(body.bulkAction);

      if (action === "VERIFY" || action === "REJECT") {
        const canVerify = await hasPermission(session.user.id, PERMISSIONS.QUESTION_VERIFY);
        if (!canVerify) return NextResponse.json({ error: "Verification permission required" }, { status: 403 });
        await prisma.selectionBankQuestion.updateMany({
          where: { id: { in: entryIds }, chapterId: params.chapterId },
          data: {
            verificationStatus: action === "VERIFY" ? "VERIFIED" : "REJECTED",
            verifiedById: session.user.id,
            verifiedAt: new Date(),
            ...(action === "VERIFY"
              ? {
                  checkQuestionAccuracy: true,
                  checkAnswerAccuracy: true,
                  checkSolutionAccuracy: true,
                  checkHindiAccuracy: true,
                  checkEnglishAccuracy: true,
                  checkReferenceVerified: true,
                }
              : {}),
          },
        });
        return NextResponse.json({ success: true, count: entryIds.length });
      }

      if (action === "MOVE_TOPIC" && body.topicId) {
        const canUpdate = await hasPermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);
        if (!canUpdate) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        await prisma.selectionBankQuestion.updateMany({
          where: { id: { in: entryIds }, chapterId: params.chapterId },
          data: {
            topicId: String(body.topicId),
            subtopicId: body.subtopicId ? String(body.subtopicId) : null,
          },
        });
        return NextResponse.json({ success: true, count: entryIds.length });
      }

      if (action === "DELETE") {
        const canDelete = await hasPermission(session.user.id, PERMISSIONS.QUESTION_DELETE);
        if (!canDelete) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        await prisma.selectionBankQuestion.deleteMany({
          where: { id: { in: entryIds }, chapterId: params.chapterId },
        });
        return NextResponse.json({ success: true, count: entryIds.length });
      }

      return NextResponse.json({ error: "Invalid bulkAction" }, { status: 400 });
    }

    const entryId = String(body.entryId || "");
    if (!entryId) {
      return NextResponse.json({ error: "entryId is required" }, { status: 400 });
    }

    if (body.verificationStatus !== undefined) {
      const status = String(body.verificationStatus);
      if (status === "VERIFIED" || status === "REJECTED") {
        const canVerify = await hasPermission(session.user.id, PERMISSIONS.QUESTION_VERIFY);
        if (!canVerify) {
          return NextResponse.json({ error: "Verification permission required" }, { status: 403 });
        }
      } else {
        const canUpdate = await hasPermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);
        if (!canUpdate) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else {
      const canUpdate = await hasPermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);
      if (!canUpdate) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updated = await prisma.selectionBankQuestion.update({
      where: { id: entryId, chapterId: params.chapterId },
      data: {
        ...(body.topicId !== undefined ? { topicId: String(body.topicId) } : {}),
        ...(body.subtopicId !== undefined ? { subtopicId: body.subtopicId ? String(body.subtopicId) : null } : {}),
        ...(body.order !== undefined ? { order: Number(body.order) } : {}),
        ...(body.referenceType !== undefined ? { referenceType: String(body.referenceType) } : {}),
        ...(body.examName !== undefined ? { examName: body.examName ? String(body.examName).trim() : null } : {}),
        ...(body.examYear !== undefined ? { examYear: body.examYear ? String(body.examYear).trim() : null } : {}),
        ...(body.sourceBook !== undefined ? { sourceBook: body.sourceBook ? String(body.sourceBook).trim() : null } : {}),
        ...(body.chapterRef !== undefined ? { chapterRef: body.chapterRef ? String(body.chapterRef).trim() : null } : {}),
        ...(body.topicRef !== undefined ? { topicRef: body.topicRef ? String(body.topicRef).trim() : null } : {}),
        ...(body.pageNumber !== undefined ? { pageNumber: body.pageNumber ? String(body.pageNumber).trim() : null } : {}),
        ...(body.questionNumber !== undefined ? { questionNumber: body.questionNumber ? String(body.questionNumber).trim() : null } : {}),
        ...(body.sourceUrl !== undefined ? { sourceUrl: body.sourceUrl ? String(body.sourceUrl).trim() : null } : {}),
        ...(body.additionalDetails !== undefined ? { additionalDetails: body.additionalDetails ? String(body.additionalDetails).trim() : null } : {}),
        ...(body.additionalReferences !== undefined ? { additionalReferences: body.additionalReferences } : {}),
        ...(body.verificationStatus !== undefined
          ? {
              verificationStatus: String(body.verificationStatus),
              ...(body.verificationStatus === "VERIFIED" || body.verificationStatus === "REJECTED"
                ? { verifiedById: session.user.id, verifiedAt: new Date() }
                : {}),
            }
          : {}),
        ...(body.verificationNotes !== undefined ? { verificationNotes: body.verificationNotes ? String(body.verificationNotes) : null } : {}),
        ...(typeof body.checkQuestionAccuracy === "boolean" ? { checkQuestionAccuracy: body.checkQuestionAccuracy } : {}),
        ...(typeof body.checkAnswerAccuracy === "boolean" ? { checkAnswerAccuracy: body.checkAnswerAccuracy } : {}),
        ...(typeof body.checkSolutionAccuracy === "boolean" ? { checkSolutionAccuracy: body.checkSolutionAccuracy } : {}),
        ...(typeof body.checkHindiAccuracy === "boolean" ? { checkHindiAccuracy: body.checkHindiAccuracy } : {}),
        ...(typeof body.checkEnglishAccuracy === "boolean" ? { checkEnglishAccuracy: body.checkEnglishAccuracy } : {}),
        ...(typeof body.checkReferenceVerified === "boolean" ? { checkReferenceVerified: body.checkReferenceVerified } : {}),
      },
    });

    return NextResponse.json({ success: true, entry: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update question entry" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canDelete = await hasPermission(session.user.id, PERMISSIONS.QUESTION_DELETE);
  if (!canDelete) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const entryId = req.nextUrl.searchParams.get("entryId");
  if (!entryId) {
    return NextResponse.json({ error: "entryId is required" }, { status: 400 });
  }

  await prisma.selectionBankQuestion.delete({
    where: { id: entryId, chapterId: params.chapterId },
  });
  return NextResponse.json({ success: true });
}
