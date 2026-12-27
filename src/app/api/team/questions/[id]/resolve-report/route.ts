import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError, apiError } from "@/lib/api/response";
import { markTestAuditsOutdatedForQuestion } from "@/lib/test-audit/audit-engine";
import { auditWriteConsistency } from "@/lib/questions/answer-consistency";

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_READ);

    const body = await request.json();
    const { action, teacherNotes, status, fixData } = body as {
      action: "UPDATE_STATUS" | "FIX_QUESTION" | "RESOLVE_ALL" | "REJECT_ALL";
      teacherNotes?: string;
      status?: string;
      fixData?: {
        statement?: string;
        options?: any;
        correctAnswer?: string;
        solution?: string;
        language?: string;
        difficulty?: string;
        chapter?: string;
        topic?: string;
      };
    };

    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: {
        translations: true,
        reports: true,
        versions: { orderBy: { versionNumber: "desc" }, take: 1 },
      },
    });

    if (!question) {
      return apiError("Question not found", 404);
    }

    if (action === "FIX_QUESTION" && fixData) {
      // 1. Snapshot the current state before modifying. Snapshots are stored
      // under the version they capture (an edit from v2 → v3 saves snapshot 2),
      // so the number to use is the question's current version — never one
      // that already has a snapshot, or the unique (question, version) key fails.
      const snapshotVersionNum = Math.max(
        question.version ?? 1,
        (question.versions[0]?.versionNumber ?? 0) + 1
      );
      const nextVersionNum = snapshotVersionNum + 1;

      await prisma.questionVersion.create({
        data: {
          questionId: question.id,
          versionNumber: snapshotVersionNum,
          editedById: session.user.id,
          reason: teacherNotes || "Corrected based on student reports",
          changeType: "CORRECTION_FROM_REPORT",
          snapshot: {
            subject: question.subject,
            chapter: question.chapter,
            topic: question.topic,
            solution: question.solution,
            status: question.status,
            translations: question.translations,
          } as any,
        },
      });

      // 2. Update Question and Translation in place
      const rawLang = (fixData.language || question.translations[0]?.language || "ENGLISH").trim().toUpperCase();
      const targetLang = rawLang === "EN" || rawLang === "ENGLISH" ? "ENGLISH" : rawLang === "HI" || rawLang === "HINDI" ? "HINDI" : rawLang;
      const existingTranslation = question.translations.find(
        (t) => t.language.toUpperCase() === targetLang
      ) || question.translations[0];

      if (existingTranslation) {
        const nextStatement =
          fixData.statement !== undefined && fixData.statement.trim()
            ? fixData.statement.trim()
            : existingTranslation.statement;
        await prisma.questionTranslation.update({
          where: { id: existingTranslation.id },
          data: {
            statement: nextStatement,
            options: (fixData.options !== undefined ? fixData.options : existingTranslation.options) as any,
            correctOptionIds:
              fixData.correctAnswer !== undefined
                ? [fixData.correctAnswer]
                : (existingTranslation.correctOptionIds as any),
            solution: fixData.solution !== undefined ? fixData.solution : existingTranslation.solution,
          },
        });
      } else if (fixData.statement?.trim()) {
        await prisma.questionTranslation.create({
          data: {
            questionId: question.id,
            language: targetLang,
            statement: fixData.statement.trim(),
            options: fixData.options || {},
            correctOptionIds: fixData.correctAnswer ? [fixData.correctAnswer] : [],
            solution: fixData.solution || null,
          },
        });
      }

      // Shared answer↔solution gate on the fixed translation (flag only).
      const reportAudit = auditWriteConsistency({
        type: question.type,
        translations: [
          {
            language: targetLang,
            solution: fixData.solution !== undefined ? fixData.solution : existingTranslation?.solution,
            options: fixData.options !== undefined ? fixData.options : existingTranslation?.options,
            correctOptionIds:
              fixData.correctAnswer !== undefined ? [fixData.correctAnswer] : existingTranslation?.correctOptionIds,
          },
        ],
      });

      await prisma.question.update({
        where: { id: question.id },
        data: {
          ...reportAudit.auditFields,
          version: nextVersionNum,
          // question.solution mirrors one translation (usually English); only
          // follow the fix when it is that translation, so fixing the Hindi
          // solution doesn't overwrite the English one here.
          solution:
            fixData.solution !== undefined &&
            (question.solution == null
              ? !existingTranslation || existingTranslation.language.toLowerCase() === "english"
              : existingTranslation?.solution === question.solution)
              ? fixData.solution
              : question.solution,
          chapter: fixData.chapter !== undefined ? fixData.chapter : question.chapter,
          topic: fixData.topic !== undefined ? fixData.topic : question.topic,
          difficulty: (fixData.difficulty as any) || question.difficulty,
          editedById: session.user.id,
          editedAt: new Date(),
          qcStatus: "UNREVIEWED",
          needsReaudit: true,
        },
      });

      await markTestAuditsOutdatedForQuestion(question.id);

      // 3. Mark all active reports on this question as RESOLVED
      await prisma.questionReport.updateMany({
        where: { questionId: question.id, status: { in: ["NEW", "CLAIMED", "UNDER_REVIEW"] } },
        data: {
          status: "RESOLVED",
          teacherNotes: teacherNotes || "Question and answer verified & corrected",
          resolvedAt: new Date(),
          claimedById: session.user.id,
        },
      });

      return apiSuccess({
        message: "Question successfully corrected in place and reports marked resolved.",
        version: nextVersionNum,
      });
    }

    if (action === "UPDATE_STATUS" && status) {
      // Update reports status
      const mappedReportStatus =
        status === "REJECTED"
          ? "REJECTED"
          : status === "RESOLVED" || status === "CORRECTED"
            ? "RESOLVED"
            : status === "UNDER_REVIEW"
              ? "CLAIMED"
              : "NEW";

      await prisma.questionReport.updateMany({
        where: { questionId: question.id },
        data: {
          status: mappedReportStatus,
          teacherNotes: teacherNotes || undefined,
          claimedById: session.user.id,
          resolvedAt: mappedReportStatus === "RESOLVED" || mappedReportStatus === "REJECTED" ? new Date() : undefined,
        },
      });

      return apiSuccess({ message: `Status updated to ${status}` });
    }

    if (action === "REJECT_ALL") {
      await prisma.questionReport.updateMany({
        where: { questionId: question.id },
        data: {
          status: "REJECTED",
          teacherNotes: teacherNotes || "Reviewed by faculty: question and answer are correct as stated.",
          claimedById: session.user.id,
          resolvedAt: new Date(),
        },
      });
      return apiSuccess({ message: "All reports marked as rejected." });
    }

    return apiError("Invalid action", 400);
  } catch (error) {
    return handleApiError(error);
  }
}
