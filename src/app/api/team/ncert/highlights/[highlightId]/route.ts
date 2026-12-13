import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { NcertHighlightReviewStatus } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

/**
 * PATCH /api/team/ncert/highlights/[highlightId]
 * Approve or reject one PENDING highlight. Only APPROVED highlights are ever
 * served to students. Body: { action: "APPROVE" | "REJECT" }
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { highlightId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("You must be signed in.", 401);
    }
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    if (action !== "APPROVE" && action !== "REJECT") {
      return apiError("action must be 'APPROVE' or 'REJECT'.", 400);
    }

    const existing = await prisma.ncertHighlight.findUnique({
      where: { id: params.highlightId },
      select: { id: true },
    });
    if (!existing) {
      return apiError("Highlight not found.", 404);
    }

    const reviewStatus =
      action === "APPROVE"
        ? NcertHighlightReviewStatus.APPROVED
        : NcertHighlightReviewStatus.REJECTED;

    const updated = await prisma.ncertHighlight.update({
      where: { id: params.highlightId },
      data: {
        reviewStatus,
        reviewedById: session.user.id,
        reviewedAt: new Date(),
      },
      select: { id: true, reviewStatus: true, reviewedAt: true },
    });

    return apiSuccess(updated);
  } catch (error) {
    return handleApiError(error);
  }
}
