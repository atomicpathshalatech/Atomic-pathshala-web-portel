import { NextRequest } from "next/server";
import crypto from "crypto";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { uploadFile } from "@/lib/storage";
import { prisma } from "@/lib/db";

export const maxDuration = 60;

const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB per image

// mime -> file extension, and the allowed set.
const ALLOWED: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Verify the bytes really are the claimed image (magic numbers), so a renamed
 * or corrupt file is rejected before it reaches storage or the vision model. */
function sniffImage(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

function generateImageResourceId(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `IMG-${datePart}-${randPart}`;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_CREATE);

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) return apiError("Please choose an image to upload.", 400);

    const declared = (file.type || "").toLowerCase();
    if (declared && !ALLOWED[declared]) {
      return apiError("Unsupported image type. Use JPG, PNG or WEBP.", 400);
    }
    if (file.size > MAX_IMAGE_SIZE) {
      return apiError("Image exceeds the maximum size of 10MB.", 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // Trust the bytes, not the name/extension.
    const sniffed = sniffImage(buffer);
    if (!sniffed) {
      return apiError("Corrupted or unsupported image. Use a valid JPG, PNG or WEBP.", 400);
    }
    const ext = ALLOWED[sniffed];
    const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");

    // Dedup: the same image reused across batches/users points at one object.
    const existing = await prisma.aiSourceImage.findUnique({ where: { fileHash } });
    if (existing) {
      return apiSuccess({
        imageId: existing.id,
        resourceId: existing.resourceId,
        fileName: existing.fileName,
        fileUrl: existing.fileUrl,
        fileSize: existing.fileSize,
        mimeType: existing.mimeType,
        isDuplicate: true,
      });
    }

    const storageKey = `ai-questions/images/${fileHash}.${ext}`;
    const fileUrl = await uploadFile({ key: storageKey, body: buffer, contentType: sniffed });

    const created = await prisma.aiSourceImage.create({
      data: {
        resourceId: generateImageResourceId(),
        fileHash,
        fileName: file.name || `image.${ext}`,
        fileUrl,
        storageKey,
        mimeType: sniffed,
        fileSize: buffer.length,
        uploadedById: session.user.id,
      },
    });

    return apiSuccess({
      imageId: created.id,
      resourceId: created.resourceId,
      fileName: created.fileName,
      fileUrl: created.fileUrl,
      fileSize: created.fileSize,
      mimeType: created.mimeType,
      isDuplicate: false,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
