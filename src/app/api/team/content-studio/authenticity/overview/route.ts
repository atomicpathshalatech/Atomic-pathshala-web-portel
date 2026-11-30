import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import {
  ensureDefaultBrandStyleProfile,
  ensureDefaultCreatorVoiceProfiles,
} from "@/lib/ai-studio/authenticity/brand-defaults";
import { resolveProviderChain } from "@/lib/ai-studio/router";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const [
      brandProfiles,
      voiceProfiles,
      projects,
      recentScripts,
      recentAssets,
      teachers,
      textProviders,
      imageProviders,
    ] = await Promise.all([
      ensureDefaultBrandStyleProfile(session.user.id).then(() =>
        prisma.brandStyleProfile.findMany({ orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] })
      ),
      ensureDefaultCreatorVoiceProfiles(session.user.id),
      prisma.contentRefinementProject.findMany({
        where: { createdById: session.user.id },
        include: {
          versions: {
            orderBy: { versionNumber: "desc" },
            take: 10,
          },
          creatorVoiceProfile: { select: { id: true, name: true } },
          brandStyleProfile: { select: { id: true, brandName: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: 25,
      }),
      prisma.contentScript.findMany({
        where: { isActive: true },
        select: {
          id: true,
          title: true,
          bodyMarkdown: true,
          language: true,
          style: true,
          updatedAt: true,
          project: { select: { id: true, title: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: 15,
      }),
      prisma.generatedAsset.findMany({
        where: { assetType: { in: ["THUMBNAIL", "IMAGE"] } },
        select: {
          id: true,
          title: true,
          publicUrl: true,
          assetType: true,
          createdAt: true,
          project: { select: { id: true, title: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 18,
      }),
      prisma.teacher.findMany({
        select: {
          id: true,
          subjects: true,
          user: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      resolveProviderChain("TEXT", "GENERAL"),
      resolveProviderChain("IMAGE", "GENERAL"),
    ]);

    return apiSuccess({
      brandProfiles,
      voiceProfiles,
      projects,
      importableScripts: recentScripts,
      importableAssets: recentAssets,
      teachers,
      providers: {
        text: textProviders.map((p) => ({
          provider: p.provider,
          modelId: p.modelId,
          displayName: p.displayName,
          isDefault: p.isDefault,
        })),
        image: imageProviders.map((p) => ({
          provider: p.provider,
          modelId: p.modelId,
          displayName: p.displayName,
          isDefault: p.isDefault,
        })),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
