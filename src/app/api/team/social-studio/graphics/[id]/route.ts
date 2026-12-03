import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { GRAPHIC_FORMATS, type GraphicFormatId } from "@/lib/social-studio/types";

const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  format: z.string().optional(),
  elements: z.array(z.any()).optional(),
  background: z.any().optional(),
  status: z.enum(["DRAFT", "READY_FOR_REVIEW", "APPROVED", "EXPORTED", "PUBLISHED", "ARCHIVED"]).optional(),
  anonymizeStudents: z.boolean().optional(),
  consentVerified: z.boolean().optional(),
  slides: z
    .array(
      z.object({
        order: z.number().int().min(0),
        title: z.string().nullable().optional(),
        background: z.any().optional(),
        elements: z.array(z.any()).default([]),
      })
    )
    .optional(),
});

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSocialStudioContext();
    const graphic = await prisma.socialMediaGraphic.findFirst({
      where: { id: params.id, isDeleted: false },
      include: {
        slides: { orderBy: { order: "asc" } },
        captions: { orderBy: { createdAt: "desc" } },
        exports: { orderBy: { createdAt: "desc" } },
        approvals: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!graphic) return apiError("Graphic not found", 404);
    return apiSuccess({ graphic });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const ctx = await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_DESIGN);
    const existing = await prisma.socialMediaGraphic.findFirst({
      where: { id: params.id, isDeleted: false },
    });
    if (!existing) return apiError("Graphic not found", 404);

    const input = patchSchema.parse(await request.json());
    const fmt = input.format ? GRAPHIC_FORMATS[input.format as GraphicFormatId] : undefined;

    const graphic = await prisma.$transaction(async (tx) => {
      if (input.slides) {
        await tx.socialMediaSlide.deleteMany({ where: { graphicId: params.id } });
        await tx.socialMediaSlide.createMany({
          data: input.slides.map((s) => ({
            graphicId: params.id,
            order: s.order,
            title: s.title || null,
            background: s.background ?? { type: "solid", value: "#FFFFFF" },
            elements: s.elements,
          })),
        });
      }
      return tx.socialMediaGraphic.update({
        where: { id: params.id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(fmt ? { format: fmt.id, width: fmt.width, height: fmt.height } : {}),
          ...(input.elements !== undefined ? { elements: input.elements } : {}),
          ...(input.background !== undefined ? { background: input.background } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.anonymizeStudents !== undefined ? { anonymizeStudents: input.anonymizeStudents } : {}),
          ...(input.consentVerified !== undefined ? { consentVerified: input.consentVerified } : {}),
        },
        include: {
          slides: { orderBy: { order: "asc" } },
          captions: { orderBy: { createdAt: "desc" } },
          exports: { orderBy: { createdAt: "desc" } },
        },
      });
    });

    await prisma.auditLog
      .create({
        data: {
          userId: ctx.userId,
          action: "SOCIAL_GRAPHIC_UPDATED",
          entityType: "SocialMediaGraphic",
          entityId: graphic.id,
        },
      })
      .catch(() => null);

    return apiSuccess({ graphic });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const ctx = await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_APPROVE);
    const existing = await prisma.socialMediaGraphic.findFirst({
      where: { id: params.id, isDeleted: false },
    });
    if (!existing) return apiError("Graphic not found", 404);

    await prisma.socialMediaGraphic.update({
      where: { id: params.id },
      data: { isDeleted: true, deletedAt: new Date(), status: "ARCHIVED" },
    });

    await prisma.auditLog
      .create({
        data: {
          userId: ctx.userId,
          action: "SOCIAL_GRAPHIC_DELETED",
          entityType: "SocialMediaGraphic",
          entityId: params.id,
        },
      })
      .catch(() => null);

    return apiSuccess({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
