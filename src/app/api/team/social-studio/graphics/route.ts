import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { GRAPHIC_FORMATS, type GraphicFormatId } from "@/lib/social-studio/types";

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(80),
  format: z.string().default("LINKEDIN_PORTRAIT"),
  templateId: z.string().nullable().optional(),
  reportId: z.string().nullable().optional(),
  relatedEntityId: z.string().nullable().optional(),
  sourceDataPeriod: z.string().nullable().optional(),
  dataSnapshot: z.any().optional(),
  elements: z.array(z.any()).default([]),
  background: z.any().optional(),
  anonymizeStudents: z.boolean().default(true),
  consentVerified: z.boolean().default(false),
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

export async function GET(request: NextRequest) {
  try {
    await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const status = sp.get("status") || undefined;
    const category = sp.get("category") || undefined;
    const q = sp.get("q")?.trim();

    const graphics = await prisma.socialMediaGraphic.findMany({
      where: {
        isDeleted: false,
        ...(status && status !== "ALL" ? { status } : {}),
        ...(category && category !== "ALL" ? { category } : {}),
        ...(q ? { title: { contains: q, mode: "insensitive" } } : {}),
      },
      include: {
        slides: { orderBy: { order: "asc" } },
        captions: { orderBy: { createdAt: "desc" }, take: 3 },
        exports: { orderBy: { createdAt: "desc" }, take: 5 },
        approvals: { orderBy: { createdAt: "desc" }, take: 5 },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    });

    return apiSuccess({ graphics });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_DESIGN);
    const input = createSchema.parse(await request.json());
    const fmt = GRAPHIC_FORMATS[(input.format as GraphicFormatId) || "LINKEDIN_PORTRAIT"] ?? GRAPHIC_FORMATS.LINKEDIN_PORTRAIT;

    const graphic = await prisma.socialMediaGraphic.create({
      data: {
        title: input.title,
        category: input.category,
        format: fmt.id,
        width: fmt.width,
        height: fmt.height,
        templateId: input.templateId || null,
        reportId: input.reportId || null,
        relatedEntityId: input.relatedEntityId || null,
        sourceDataPeriod: input.sourceDataPeriod || null,
        dataSnapshot: input.dataSnapshot ?? undefined,
        elements: input.elements,
        background: input.background ?? { type: "solid", value: "#FFFFFF" },
        anonymizeStudents: input.anonymizeStudents,
        consentVerified: input.consentVerified,
        status: "DRAFT",
        createdById: ctx.userId,
        slides: input.slides?.length
          ? {
              create: input.slides.map((s) => ({
                order: s.order,
                title: s.title || null,
                background: s.background ?? { type: "solid", value: "#FFFFFF" },
                elements: s.elements,
              })),
            }
          : {
              create: [
                {
                  order: 0,
                  title: "Slide 1",
                  background: input.background ?? { type: "solid", value: "#FFFFFF" },
                  elements: input.elements,
                },
              ],
            },
      },
      include: {
        slides: { orderBy: { order: "asc" } },
        captions: true,
        exports: true,
      },
    });

    await prisma.auditLog
      .create({
        data: {
          userId: ctx.userId,
          action: "SOCIAL_GRAPHIC_CREATED",
          entityType: "SocialMediaGraphic",
          entityId: graphic.id,
          metadata: { title: graphic.title, category: graphic.category, format: graphic.format },
        },
      })
      .catch(() => null);

    return apiSuccess({ graphic }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
