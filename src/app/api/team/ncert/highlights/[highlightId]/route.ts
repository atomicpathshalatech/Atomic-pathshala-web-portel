import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({ action: z.enum(["APPROVE", "REJECT"]) });

/** Approve or reject a single PENDING (or previously-decided) highlight. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { highlightId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

    const { action } = bodySchema.parse(await request.json());
    const existing = await prisma.ncertHighlight.findUnique({
      where: { id: params.highlightId },
      select: { id: true },
    });
    if (!existing) return apiError("Highlight not found", 404);

    const updated = await prisma.ncertHighlight.update({
      where: { id: params.highlightId },
      data: {
        reviewStatus: action === "APPROVE" ? "APPROVED" : "REJECTED",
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
