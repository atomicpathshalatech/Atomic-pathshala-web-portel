import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { ensureDefaultBrandStyleProfile } from "@/lib/ai-studio/authenticity/brand-defaults";

const brandSchema = z.object({
  brandName: z.string().min(2).max(120),
  tagline: z.string().max(240).optional(),
  audience: z.array(z.string()).default([]),
  subjects: z.array(z.string()).default([]),
  subjectColors: z.record(z.string()).optional(),
  visualPreferences: z.record(z.unknown()).optional(),
  toneRules: z.array(z.string()).default([]),
  avoidedPhrases: z.array(z.string()).default([]),
  preferredTerms: z.array(z.string()).default([]),
  ctaTemplates: z.array(z.string()).default([]),
  isDefault: z.boolean().default(false),
});

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    await ensureDefaultBrandStyleProfile(session.user.id);
    const profiles = await prisma.brandStyleProfile.findMany({
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });
    return apiSuccess(profiles);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const body = brandSchema.parse(await req.json());
    if (body.isDefault) {
      await prisma.brandStyleProfile.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
    }

    const created = await prisma.brandStyleProfile.create({
      data: {
        brandName: body.brandName,
        tagline: body.tagline || null,
        audience: body.audience,
        subjects: body.subjects,
        subjectColors: (body.subjectColors as Prisma.InputJsonValue) || undefined,
        visualPreferences: (body.visualPreferences as Prisma.InputJsonValue) || undefined,
        toneRules: body.toneRules,
        avoidedPhrases: body.avoidedPhrases,
        preferredTerms: body.preferredTerms,
        ctaTemplates: body.ctaTemplates,
        isDefault: body.isDefault,
        createdById: session.user.id,
      },
    });
    return apiSuccess(created, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
