import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";

const recordExportSchema = z.object({
  graphicId: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  format: z.enum(["PNG", "JPG", "PDF", "ZIP"]),
  platformFormat: z.string().optional(),
  fileName: z.string().trim().min(1).max(255),
  fileUrl: z.string().nullable().optional(),
  templateId: z.string().nullable().optional(),
  reportSource: z.string().nullable().optional(),
});

export async function GET(request: NextRequest) {
  try {
    await requireSocialStudioContext();
    const format = new URL(request.url).searchParams.get("format") || undefined;
    const exports = await prisma.socialMediaExport.findMany({
      where: format && format !== "ALL" ? { format } : undefined,
      include: {
        graphic: { select: { id: true, title: true, status: true, category: true, format: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return apiSuccess({ exports });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_DESIGN);
    const input = recordExportSchema.parse(await request.json());

    const created = await prisma.$transaction(async (tx) => {
      const exp = await tx.socialMediaExport.create({
        data: {
          graphicId: input.graphicId || null,
          title: input.title,
          format: input.format,
          platformFormat: input.platformFormat || null,
          fileName: input.fileName,
          fileUrl: input.fileUrl || null,
          templateId: input.templateId || null,
          reportSource: input.reportSource || null,
          exportedById: ctx.userId,
        },
      });
      if (input.graphicId) {
        await tx.socialMediaGraphic
          .update({
            where: { id: input.graphicId },
            data: { status: "EXPORTED" },
          })
          .catch(() => null);
      }
      return exp;
    });

    await prisma.auditLog
      .create({
        data: {
          userId: ctx.userId,
          action: "SOCIAL_GRAPHIC_EXPORTED",
          entityType: "SocialMediaExport",
          entityId: created.id,
          metadata: { format: created.format, fileName: created.fileName, graphicId: created.graphicId },
        },
      })
      .catch(() => null);

    return apiSuccess({ exportRecord: created }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
