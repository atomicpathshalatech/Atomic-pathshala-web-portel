import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";

const updateSettingsSchema = z.object({
  brandName: z.string().trim().min(1).max(120).optional(),
  tagline: z.string().trim().max(300).optional(),
  taglineHindi: z.string().trim().max(300).optional(),
  primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  secondaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  successColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  warningColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  logoUrl: z.string().max(500).optional(),
  websiteUrl: z.string().max(200).optional(),
  defaultFooter: z.string().max(250).optional(),
  linkedinHandle: z.string().max(120).nullable().optional(),
  instagramHandle: z.string().max(120).nullable().optional(),
  defaultLanguage: z.enum(["EN", "HI", "HINGLISH"]).optional(),
});

export async function GET() {
  try {
    await requireSocialStudioContext();
    let settings = await prisma.socialMediaBrandSettings.findFirst();
    if (!settings) {
      settings = await prisma.socialMediaBrandSettings.create({ data: {} });
    }
    return apiSuccess({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_SETTINGS);
    const input = updateSettingsSchema.parse(await request.json());

    const existing = await prisma.socialMediaBrandSettings.findFirst();
    const settings = existing
      ? await prisma.socialMediaBrandSettings.update({
          where: { id: existing.id },
          data: { ...input, updatedById: ctx.userId },
        })
      : await prisma.socialMediaBrandSettings.create({
          data: { ...input, updatedById: ctx.userId },
        });

    return apiSuccess({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}
