import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { submitVideoGenerationJob } from "@/lib/ai-studio/video/providers";

export const runtime = "nodejs";
export const maxDuration = 120;

// §3 — "Creator photo → presenter clip". This is IMAGE-TO-VIDEO motion only:
// it adds subtle, natural movement to an authorized faculty photo. It does NOT
// lip-sync to a script and is not a true talking-head. The script text, when
// given, only guides expression/mood — the output never claims to be spoken.
const bodySchema = z.object({
  imageUrl: z.string().trim().url().max(600),
  provider: z.string().trim().max(40),
  model: z.string().trim().max(80),
  script: z.string().trim().max(4000).optional(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional(),
  durationSec: z.number().int().min(3).max(10).optional(),
  cameraMovement: z.string().trim().max(60).optional(),
});

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const clips = await prisma.videoGeneration.findMany({
      where: { createdById: session.user.id, projectId: null, mode: "IMAGE_TO_VIDEO" },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        status: true,
        progress: true,
        videoUrl: true,
        referenceImageUrl: true,
        aspectRatio: true,
        durationSec: true,
        errorMessage: true,
        createdAt: true,
      },
    });
    return apiSuccess({ clips });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());

    const prompt = [
      "Authorized presenter portrait. Add subtle, natural presenter motion — gentle head movement, blinking, slight body sway, as if calmly addressing a class.",
      body.script ? `Mood/context (NOT lip-synced): ${body.script.slice(0, 500)}` : "",
      "Keep the face identity, framing, and background stable. No exaggerated motion.",
    ]
      .filter(Boolean)
      .join(" ");

    const { videoGen } = await submitVideoGenerationJob({
      provider: body.provider,
      model: body.model,
      mode: "IMAGE_TO_VIDEO",
      prompt,
      aspectRatio: body.aspectRatio ?? "9:16",
      durationSec: body.durationSec ?? 5,
      referenceImageUrl: body.imageUrl,
      cameraMovement: body.cameraMovement,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });

    return apiSuccess(
      {
        videoGenId: videoGen.id,
        notice:
          "This adds natural presenter motion to the photo. It is NOT lip-synced to any script and is not a true talking-head.",
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
