import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeImageAndThumbnail } from "@/lib/ai-studio/authenticity/image-engine";
import { persistGeneratedStudioAsset } from "@/lib/ai-studio/storage";
import { getR2ObjectBuffer } from "@/lib/storage/r2-client";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_THUMBNAIL);

    const formData = await req.formData();
    const file = formData.get("file");
    const existingAssetId = formData.get("existingAssetId")?.toString().trim() || "";
    const topic = formData.get("topic")?.toString().trim() || "";
    const subject = formData.get("subject")?.toString().trim() || "";
    const isThumbnail = formData.get("isThumbnail")?.toString() !== "false";
    const preferredProvider = formData.get("preferredProvider")?.toString().trim() || undefined;
    const projectIdInput = formData.get("projectId")?.toString().trim() || null;

    let buffer: Buffer;
    let mimeType = "image/png";
    let originalImageUrl = "";
    let filename = `image-${Date.now()}.png`;

    if (file instanceof File) {
      if (file.size > MAX_IMAGE_BYTES) {
        return apiError("Image exceeds 10MB limit.", 400);
      }
      mimeType = file.type || "image/png";
      if (!ALLOWED_MIME.has(mimeType)) {
        return apiError("Unsupported image type. Upload PNG, JPEG, or WebP.", 400);
      }
      buffer = Buffer.from(await file.arrayBuffer());
      filename = file.name || filename;

      const persisted = await persistGeneratedStudioAsset({
        userId: session.user.id,
        assetType: isThumbnail ? "THUMBNAIL" : "IMAGE",
        buffer,
        filename,
        mimeType,
        title: `Original Upload: ${filename}`,
      });
      originalImageUrl = persisted.generatedAsset.publicUrl || `/api/files/${persisted.fileAsset.id}/open`;
    } else if (existingAssetId) {
      const asset = await prisma.generatedAsset.findUnique({
        where: { id: existingAssetId },
        select: { id: true, storageKey: true, publicUrl: true, title: true, fileAssetId: true },
      });
      if (!asset?.storageKey) {
        return apiError("Selected asset not found in storage.", 404);
      }
      const downloaded = await getR2ObjectBuffer(asset.storageKey);
      if (!downloaded) {
        return apiError("Selected asset binary not found in storage.", 404);
      }
      buffer = downloaded.buffer;
      mimeType = downloaded.contentType || "image/png";
      originalImageUrl = asset.publicUrl || `/api/files/${asset.fileAssetId}/open`;
      filename = asset.title || filename;
    } else {
      return apiError("Please upload an image or select an existing studio asset.", 400);
    }

    const result = await analyzeImageAndThumbnail({
      imageBuffer: buffer,
      mimeType,
      topic,
      subject,
      isThumbnail,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
      preferredProvider,
    });

    // Save/create project version 1 (Original + Analysis)
    const project = await prisma.$transaction(async (tx) => {
      let projId = projectIdInput;
      if (projId) {
        const found = await tx.contentRefinementProject.findUnique({
          where: { id: projId },
          select: { id: true, createdById: true },
        });
        if (!found || found.createdById !== session.user.id) projId = null;
      }

      if (!projId) {
        const created = await tx.contentRefinementProject.create({
          data: {
            title: topic ? `${isThumbnail ? "Thumbnail" : "Image"}: ${topic}` : `${isThumbnail ? "Thumbnail" : "Image"}: ${filename}`,
            projectKind: isThumbnail ? "THUMBNAIL" : "IMAGE",
            contentType: isThumbnail ? "YouTube Thumbnail" : "Educational Creative",
            platform: isThumbnail ? "YouTube" : "Social / App",
            language: "English",
            tone: "Atomic Pathshala Brand",
            currentVersionNumber: 1,
            createdById: session.user.id,
          },
        });
        projId = created.id;
      }

      const latest = await tx.contentRefinementVersion.findFirst({
        where: { projectId: projId },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      });
      const versionNumber = (latest?.versionNumber ?? 0) + 1;

      await tx.contentRefinementVersion.create({
        data: {
          projectId: projId,
          versionNumber,
          label: versionNumber === 1 ? "Original + Analysis" : `Analysis (v${versionNumber})`,
          stage: "ORIGINAL",
          originalImageUrl,
          provider: result.provider,
          model: result.model,
          imageAnalysisJson: {
            analysis: result.analysis,
            metadata: result.metadata,
          } as unknown as Prisma.InputJsonValue,
          qualityReportJson: result.thumbnailQualityReport as unknown as Prisma.InputJsonValue,
          createdById: session.user.id,
        },
      });

      await tx.contentRefinementProject.update({
        where: { id: projId },
        data: { currentVersionNumber: versionNumber },
      });

      return tx.contentRefinementProject.findUnique({
        where: { id: projId },
        include: { versions: { orderBy: { versionNumber: "desc" }, take: 20 } },
      });
    });

    return apiSuccess({
      ...result,
      originalImageUrl,
      project,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
