import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { BUILT_IN_TEMPLATES } from "@/lib/social-studio/default-templates";

const createTemplateSchema = z.object({
  name: z.string().trim().min(1).max(150),
  category: z.string().trim().min(1).max(80),
  description: z.string().max(500).optional(),
  defaultFormat: z.string().default("LINKEDIN_PORTRAIT"),
  supportedFormats: z.array(z.string()).default(["LINKEDIN_PORTRAIT", "IG_PORTRAIT", "IG_SQUARE"]),
  colorTheme: z.any().default({ primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" }),
  elements: z.array(z.any()).default([]),
  dataBindings: z.any().optional(),
  isDefault: z.boolean().default(false),
});

export async function GET(request: NextRequest) {
  try {
    await requireSocialStudioContext();
    const category = new URL(request.url).searchParams.get("category") || undefined;

    const custom = await prisma.socialMediaTemplate.findMany({
      where: {
        isActive: true,
        ...(category && category !== "ALL" ? { category } : {}),
      },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });

    const builtIn = BUILT_IN_TEMPLATES.filter((t) => !category || category === "ALL" || t.category === category).map(
      (t) => ({ ...t, isBuiltIn: true, isDefault: true, isActive: true })
    );

    return apiSuccess({
      templates: [
        ...custom.map((c) => ({ ...c, isBuiltIn: false })),
        ...builtIn,
      ],
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext(PERMISSIONS.SOCIAL_STUDIO_DESIGN);
    const input = createTemplateSchema.parse(await request.json());

    const template = await prisma.socialMediaTemplate.create({
      data: {
        name: input.name,
        category: input.category,
        description: input.description || null,
        defaultFormat: input.defaultFormat,
        supportedFormats: input.supportedFormats,
        colorTheme: input.colorTheme,
        elements: input.elements,
        dataBindings: input.dataBindings ?? undefined,
        isDefault: input.isDefault,
        createdById: ctx.userId,
      },
    });

    return apiSuccess({ template }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
