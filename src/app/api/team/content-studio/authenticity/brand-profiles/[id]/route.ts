import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";

const patchBrandSchema = z.object({
  brandName: z.string().min(2).max(120).optional(),
  tagline: z.string().max(240).optional().nullable(),
  audience: z.array(z.string()).optional(),
  subjects: z.array(z.string()).optional(),
  subjectColors: z.record(z.string()).optional(),
  visualPreferences: z.record(z.unknown()).optional(),
  toneRules: z.array(z.string()).optional(),
  avoidedPhrases: z.array(z.string()).optional(),
  preferredTerms: z.array(z.string()).optional(),
  ctaTemplates: z.array(z.string()).optional(),
  isDefault: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const { id } = await params;
    const existing = await prisma.brandStyleProfile.findUnique({ where: { id } });
    if (!existing) return apiError("Brand profile not found.", 404);

    const body = patchBrandSchema.parse(await req.json());
    if (body.isDefault) {
      await prisma.brandStyleProfile.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
    }

    const updated = await prisma.brandStyleProfile.update({
      where: { id },
      data: {
        ...(body.brandName !== undefined ? { brandName: body.brandName } : {}),
        ...(body.tagline !== undefined ? { tagline: body.tagline } : {}),
        ...(body.audience !== undefined ? { audience: body.audience } : {}),
        ...(body.subjects !== undefined ? { subjects: body.subjects } : {}),
        ...(body.subjectColors !== undefined
          ? { subjectColors: body.subjectColors as Prisma.InputJsonValue }
          : {}),
        ...(body.visualPreferences !== undefined
          ? { visualPreferences: body.visualPreferences as Prisma.InputJsonValue }
          : {}),
        ...(body.toneRules !== undefined ? { toneRules: body.toneRules } : {}),
        ...(body.avoidedPhrases !== undefined ? { avoidedPhrases: body.avoidedPhrases } : {}),
        ...(body.preferredTerms !== undefined ? { preferredTerms: body.preferredTerms } : {}),
        ...(body.ctaTemplates !== undefined ? { ctaTemplates: body.ctaTemplates } : {}),
        ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
      },
    });
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const { id } = await params;
    const existing = await prisma.brandStyleProfile.findUnique({ where: { id } });
    if (!existing) return apiError("Brand profile not found.", 404);
    if (existing.isDefault) {
      return apiError("Cannot delete the default brand profile.", 400);
    }

    await prisma.brandStyleProfile.delete({ where: { id } });
    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
