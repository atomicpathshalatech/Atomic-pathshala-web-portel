import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeImageAndThumbnail, refineImageWithStudio } from "@/lib/ai-studio/authenticity/image-engine";
import { ImageAnalysisReport, ImageRefinementActionId } from "@/lib/ai-studio/authenticity/types";
import { StudioProviderError } from "@/lib/ai-studio/types";
import { getR2ObjectBuffer } from "@/lib/storage/r2-client";

export const maxDuration = 60;

const refineImageSchema = z.object({
  projectId: z.string().optional().nullable(),
  originalImageUrl: z.string().optional(),
  actions: z.array(z.string()).default(["IMPROVE_COMPOSITION", "IMPROVE_CONTRAST"]),
  preserveTemplate: z.boolean().default(false),
  requestedModifications: z.string().max(2000).optional(),
  topic: z.string().max(240).optional(),
  subject: z.string().max(120).optional(),
  headlineText: z.string().max(120).optional(),
  variationCount: z.number().int().min(1).max(3).default(1),
  aspectRatio: z.enum(["16:9", "1:1", "9:16"]).default("16:9"),
  preferredProvider: z.string().optional(),
  analysis: z.record(z.unknown()).optional(),
});

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_THUMBNAIL);

    const body = refineImageSchema.parse(await req.json());

    // Attempt to load source image buffer from originalImageUrl if it's an internal /api/files/:id/open URL
    let sourceImageBuffer: Buffer | undefined;
    let sourceMimeType: string | undefined;
    if (body.originalImageUrl) {
      const match = body.originalImageUrl.match(/\/api\/files\/([^/]+)\/open/);
      if (match?.[1]) {
        const fileAsset = await prisma.fileAsset.findUnique({
          where: { id: match[1] },
          select: { storageKey: true, mimeType: true },
        });
        if (fileAsset?.storageKey) {
          const downloaded = await getR2ObjectBuffer(fileAsset.storageKey);
          if (downloaded) {
            sourceImageBuffer = downloaded.buffer;
            sourceMimeType = downloaded.contentType || fileAsset.mimeType || "image/png";
          }
        }
      }
    }

    const result = await refineImageWithStudio({
      sourceImageBuffer,
      sourceMimeType,
      analysis: body.analysis as unknown as ImageAnalysisReport | undefined,
      actions: body.actions as ImageRefinementActionId[],
      preserveTemplate: body.preserveTemplate,
      requestedModifications: body.requestedModifications,
      topic: body.topic,
      subject: body.subject,
      headlineText: body.headlineText,
      variationCount: body.variationCount,
      aspectRatio: body.aspectRatio,
      preferredProvider: body.preferredProvider,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });

    const primaryAsset = result.refinedAssets[0];

    // Re-score the improved thumbnail so the user sees Before vs After scores
    let updatedQualityReport = null;
    let updatedAnalysis = null;
    if (result.primaryBuffer) {
      try {
        const recheck = await analyzeImageAndThumbnail({
          imageBuffer: result.primaryBuffer,
          mimeType: result.primaryMimeType || "image/png",
          topic: body.topic,
          subject: body.subject,
          isThumbnail: true,
          userId: session.user.id,
          roleName: session.user.role ?? undefined,
          preferredProvider: body.preferredProvider,
        });
        updatedQualityReport = recheck.thumbnailQualityReport;
        updatedAnalysis = recheck.analysis;
      } catch {
        // Non-fatal: still return refined image even if re-scoring fails
      }
    }

    let project = null;

    if (body.projectId) {
      const existing = await prisma.contentRefinementProject.findUnique({
        where: { id: body.projectId },
        select: { id: true, createdById: true },
      });
      if (existing && existing.createdById === session.user.id) {
        project = await prisma.$transaction(async (tx) => {
          const latest = await tx.contentRefinementVersion.findFirst({
            where: { projectId: existing.id },
            orderBy: { versionNumber: "desc" },
            select: { versionNumber: true },
          });
          const versionNumber = (latest?.versionNumber ?? 0) + 1;

          await tx.contentRefinementVersion.create({
            data: {
              projectId: existing.id,
              versionNumber,
              label:
                result.refinedAssets.length > 1
                  ? `Variations x${result.refinedAssets.length} (v${versionNumber})`
                  : `Refined Creative (v${versionNumber})`,
              stage: "IMAGE_REFINEMENT",
              originalImageUrl: body.originalImageUrl || null,
              refinedImageUrl: primaryAsset?.url || null,
              variationUrls: result.refinedAssets as unknown as Prisma.InputJsonValue,
              provider: primaryAsset?.provider || null,
              model: primaryAsset?.model || null,
              settingsJson: {
                actions: body.actions,
                preserveTemplate: body.preserveTemplate,
                requestedModifications: body.requestedModifications,
                aspectRatio: body.aspectRatio,
              } as Prisma.InputJsonValue,
              createdById: session.user.id,
            },
          });

          await tx.contentRefinementProject.update({
            where: { id: existing.id },
            data: { currentVersionNumber: versionNumber },
          });

          return tx.contentRefinementProject.findUnique({
            where: { id: existing.id },
            include: { versions: { orderBy: { versionNumber: "desc" }, take: 20 } },
          });
        });
      }
    }

    return apiSuccess({
      refinedAssets: result.refinedAssets,
      promptUsed: result.promptUsed,
      updatedQualityReport,
      updatedAnalysis,
      project,
    });
  } catch (err) {
    if (err instanceof StudioProviderError) {
      return apiError(err.message, err.code === "NOT_CONFIGURED" || err.code === "BUDGET_EXCEEDED" ? 400 : 502, {
        code: err.code,
      });
    }
    return handleApiError(err);
  }
}
