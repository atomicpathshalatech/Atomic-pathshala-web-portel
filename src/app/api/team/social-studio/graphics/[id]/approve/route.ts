import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";

const approveSchema = z.object({
  action: z.enum(["SUBMITTED", "APPROVED", "REJECTED", "CHANGES_REQUESTED"]),
  note: z.string().max(1000).optional(),
});

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const input = approveSchema.parse(await request.json());
    const reqPerm =
      input.action === "SUBMITTED" ? PERMISSIONS.SOCIAL_STUDIO_DESIGN : PERMISSIONS.SOCIAL_STUDIO_APPROVE;
    const ctx = await requireSocialStudioContext(reqPerm);

    const existing = await prisma.socialMediaGraphic.findFirst({
      where: { id: params.id, isDeleted: false },
    });
    if (!existing) return apiError("Graphic not found", 404);

    const nextStatus =
      input.action === "SUBMITTED"
        ? "READY_FOR_REVIEW"
        : input.action === "APPROVED"
        ? "APPROVED"
        : "DRAFT";

    const [graphic] = await prisma.$transaction([
      prisma.socialMediaGraphic.update({
        where: { id: params.id },
        data: {
          status: nextStatus,
          ...(input.action === "APPROVED" ? { approvedById: ctx.userId, approvedAt: new Date() } : {}),
        },
      }),
      prisma.socialMediaApproval.create({
        data: {
          graphicId: params.id,
          action: input.action,
          note: input.note || null,
          actorId: ctx.userId,
        },
      }),
    ]);

    return apiSuccess({ graphic });
  } catch (error) {
    return handleApiError(error);
  }
}
