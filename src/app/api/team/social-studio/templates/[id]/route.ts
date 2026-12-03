import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(500).nullable().optional(),
  defaultFormat: z.string().optional(),
  supportedFormats: z.array(z.string()).optional(),
  colorTheme: z.any().optional(),
  elements: z.array(z.any()).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_DESIGN);
    const existing = await prisma.socialMediaTemplate.findUnique({ where: { id: params.id } });
    if (!existing) return apiError("Template not found", 404);
    const input = patchSchema.parse(await request.json());
    const template = await prisma.socialMediaTemplate.update({
      where: { id: params.id },
      data: input,
    });
    return apiSuccess({ template });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_DESIGN);
    const existing = await prisma.socialMediaTemplate.findUnique({ where: { id: params.id } });
    if (!existing) return apiError("Template not found", 404);
    await prisma.socialMediaTemplate.update({
      where: { id: params.id },
      data: { isActive: false },
    });
    return apiSuccess({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
