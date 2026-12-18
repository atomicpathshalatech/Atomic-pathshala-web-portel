import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { buildCompleteYoutubePackage } from "@/lib/ai-studio/youtube/package-engine";

const patchSchema = z.object({
  youtubePackageId: z.string(),
  primaryTitle: z.string().optional(),
  primaryTitleReason: z.string().optional(),
  description: z.string().optional(),
  openingLines: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  hashtags: z.array(z.string()).optional(),
  targetSearchPhrases: z.array(z.string()).optional(),
  relatedKeywords: z.array(z.string()).optional(),
  playlistRecommendation: z.string().optional(),
  pinnedComment: z.string().optional(),
  cta: z.string().optional(),
  publishingStrategy: z.string().optional(),
});

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const latest = await prisma.youtubePackage.findFirst({
      where: { projectId: params.id },
      orderBy: { createdAt: "desc" },
    });
    return apiSuccess({ package: latest });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const pkg = await buildCompleteYoutubePackage({
      projectId: params.id,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    return apiSuccess({ package: pkg }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const body = patchSchema.parse(await req.json());
    const existing = await prisma.youtubePackage.findFirst({
      where: { id: body.youtubePackageId, projectId: params.id },
    });
    if (!existing) return apiError("YouTube package not found", 404);

    const updated = await prisma.youtubePackage.update({
      where: { id: body.youtubePackageId },
      data: {
        ...(body.primaryTitle !== undefined ? { primaryTitle: body.primaryTitle } : {}),
        ...(body.primaryTitleReason !== undefined ? { primaryTitleReason: body.primaryTitleReason } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.openingLines !== undefined
          ? { openingLines: body.openingLines as unknown as Prisma.InputJsonValue }
          : {}),
        ...(body.tags !== undefined ? { tags: body.tags } : {}),
        ...(body.hashtags !== undefined ? { hashtags: body.hashtags } : {}),
        ...(body.targetSearchPhrases !== undefined ? { targetSearchPhrases: body.targetSearchPhrases } : {}),
        ...(body.relatedKeywords !== undefined ? { relatedKeywords: body.relatedKeywords } : {}),
        ...(body.playlistRecommendation !== undefined ? { playlistRecommendation: body.playlistRecommendation } : {}),
        ...(body.pinnedComment !== undefined ? { pinnedComment: body.pinnedComment } : {}),
        ...(body.cta !== undefined ? { cta: body.cta } : {}),
        ...(body.publishingStrategy !== undefined ? { publishingStrategy: body.publishingStrategy } : {}),
      },
    });

    await prisma.contentHistory.create({
      data: {
        projectId: params.id,
        entityType: "SEO",
        entityId: updated.id,
        version: 1,
        snapshot: { kind: "YOUTUBE_PACKAGE", updatedAt: new Date().toISOString() },
        changeSummary: "Edited Complete YouTube Package",
        actorId: session.user.id,
      },
    });

    return apiSuccess({ package: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
