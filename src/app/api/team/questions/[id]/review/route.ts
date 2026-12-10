import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, hasPermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

export const dynamic = "force-dynamic";

/**
 * §4.2 — Question-ID review. Returns the question as it stands now (statement,
 * options, correct answer per language) plus how many student attempts included
 * it and how they did, so an admin can review a flagged question by its ID and
 * decide whether a correction is needed.
 */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_READ);

    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: {
        translations: { select: { language: true, statement: true, options: true, correctOptionIds: true, solution: true } },
        corrections: { orderBy: { appliedAt: "desc" }, take: 20 },
      },
    });
    if (!question) return apiError("Question not found", 404);

    // Usage + performance across submitted attempts (every test the question is in).
    const answers = await prisma.attemptAnswer.findMany({
      where: { questionId: params.id, attempt: { status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] } } },
      select: { isCorrect: true, attemptId: true },
    });
    const attemptCount = answers.length;
    const correct = answers.filter((a) => a.isCorrect === true).length;
    const incorrect = answers.filter((a) => a.isCorrect === false).length;

    return apiSuccess({
      question: {
        id: question.id,
        questionCode: question.questionCode,
        type: question.type,
        translations: question.translations,
      },
      corrections: question.corrections,
      attemptStats: {
        attemptCount,
        correct,
        incorrect,
        unanswered: attemptCount - correct - incorrect,
        accuracy: attemptCount > 0 ? Math.round((correct / attemptCount) * 100) : null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE || PERMISSIONS.QUESTION_VERIFY);

    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: { translations: true },
    });
    if (!question) return apiError("Question not found", 404);

    const isAssignAdmin =
      (await hasPermission(session.user.id, PERMISSIONS.QUESTION_ASSIGN)) ||
      (await hasPermission(session.user.id, PERMISSIONS.QUESTION_APPROVE));

    // Security: Only assigned teacher or admin can review this question
    if (!isAssignAdmin && question.assignedToId && question.assignedToId !== session.user.id) {
      return apiError("Forbidden: You can only review questions assigned to you.", 403);
    }

    const body = await request.json();
    const { stage, action, notes } = body;
    // stage: "SUBMIT_TO_REVIEW_1" | "REVIEW_1" | "REVIEW_2" | "VERIFY"
    // action: "APPROVE" | "REJECT" | "REQUEST_CHANGES" | "VERIFY"

    const now = new Date();

    if (stage === "SUBMIT_TO_REVIEW_1") {
      const updated = await prisma.question.update({
        where: { id: params.id },
        data: {
          status: "REVIEW_1",
          review1Status: "PENDING",
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "QUESTION_SUBMITTED_TO_REVIEW_1",
          entityType: "Question",
          entityId: params.id,
        },
      });

      return apiSuccess({ question: updated });
    }

    if (stage === "REVIEW_1") {
      if (action === "APPROVE") {
        const updated = await prisma.question.update({
          where: { id: params.id },
          data: {
            status: "REVIEW_2",
            review1Status: "APPROVED",
            review1ById: session.user.id,
            review1At: now,
            review1Notes: notes?.trim() || null,
            review2Status: "PENDING",
            ...(question.assignedToId
              ? {
                  correctionStatus: "COMPLETED",
                  correctionSubmittedAt: now,
                  correctionSubmittedById: session.user.id,
                  correctionNotes: notes?.trim() || question.correctionNotes,
                }
              : {}),
          },
        });

        await prisma.auditLog.create({
          data: {
            userId: session.user.id,
            action: "QUESTION_REVIEW_1_APPROVED",
            entityType: "Question",
            entityId: params.id,
          },
        });

        return apiSuccess({ question: updated });
      } else {
        const updated = await prisma.question.update({
          where: { id: params.id },
          data: {
            status: action === "REJECT" ? "REJECTED" : "DRAFT",
            review1Status: action === "REJECT" ? "REJECTED" : "CHANGES_REQUESTED",
            review1ById: session.user.id,
            review1At: now,
            review1Notes: notes?.trim() || null,
            isPublished: false,
            ...(question.assignedToId
              ? {
                  correctionStatus: action === "REJECT" ? "REJECTED" : "REWORK",
                  correctionSubmittedAt: now,
                  correctionSubmittedById: session.user.id,
                  correctionNotes: notes?.trim() || question.correctionNotes,
                }
              : {}),
          },
        });

        await prisma.auditLog.create({
          data: {
            userId: session.user.id,
            action: `QUESTION_REVIEW_1_${action}`,
            entityType: "Question",
            entityId: params.id,
            metadata: { notes },
          },
        });

        return apiSuccess({ question: updated });
      }
    }

    if (stage === "VERIFY" || action === "VERIFY") {
      const updated = await prisma.question.update({
        where: { id: params.id },
        data: {
          status: "VERIFIED",
          review2Status: "APPROVED",
          review2ById: session.user.id,
          review2At: now,
          review2Notes: notes?.trim() || null,
          qcStatus: "VERIFIED",
          qcReviewedAt: now,
          aiVerified: true,
          isPublished: true,
          publishedAt: now,
          publishedById: session.user.id,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "QUESTION_QC_DIRECTOR_VERIFIED",
          entityType: "Question",
          entityId: params.id,
          metadata: { notes },
        },
      });

      return apiSuccess({
        question: updated,
        message: "Question officially verified and published to Atomic Question Bank",
      });
    }

    if (stage === "REVIEW_2") {
      if (action === "APPROVE") {
        // Enforce: Review 1 must already be approved
        if (question.review1Status !== "APPROVED") {
          return apiError("Cannot complete Review 2: Review 1 must be approved first.", 400);
        }

        const updated = await prisma.question.update({
          where: { id: params.id },
          data: {
            status: "VERIFIED",
            review2Status: "APPROVED",
            review2ById: session.user.id,
            review2At: now,
            review2Notes: notes?.trim() || null,
            qcStatus: "VERIFIED",
            qcReviewedAt: now,
            aiVerified: true,
            isPublished: true,
            publishedAt: now,
            publishedById: session.user.id,
          },
        });

        await prisma.auditLog.create({
          data: {
            userId: session.user.id,
            action: "QUESTION_REVIEW_2_APPROVED_VERIFIED",
            entityType: "Question",
            entityId: params.id,
          },
        });

        return apiSuccess({
          question: updated,
          message: "Question verified and published to Atomic Question Bank",
        });
      } else {
        const updated = await prisma.question.update({
          where: { id: params.id },
          data: {
            status: action === "REJECT" ? "REJECTED" : "DRAFT",
            review2Status: action === "REJECT" ? "REJECTED" : "CHANGES_REQUESTED",
            review2ById: session.user.id,
            review2At: now,
            review2Notes: notes?.trim() || null,
            isPublished: false,
          },
        });

        await prisma.auditLog.create({
          data: {
            userId: session.user.id,
            action: `QUESTION_REVIEW_2_${action}`,
            entityType: "Question",
            entityId: params.id,
            metadata: { notes },
          },
        });

        return apiSuccess({ question: updated });
      }
    }

    return apiError("Invalid review stage or action", 400);
  } catch (error) {
    return handleApiError(error);
  }
}
