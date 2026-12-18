import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzePostLiveVideo } from "@/lib/ai-studio/postlive/report-engine";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z.object({
  videoUrlOrId: z.string().trim().min(5).max(400),
  sourceType: z.enum(["URL", "CHANNEL_VIDEO", "LIVE_SESSION", "PROJECT"]).optional(),
  preferChannelKey: z.enum(["APP", "MAIN"]).optional(),
  manualTranscript: z.string().max(200000).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const reports = await prisma.postLiveOptimization.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        youtubeVideoId: true,
        videoUrl: true,
        channelKey: true,
        status: true,
        currentMetadata: true,
        createdAt: true,
      },
    });
    return apiSuccess({ reports });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());
    const { id } = await analyzePostLiveVideo({
      videoUrlOrId: body.videoUrlOrId,
      sourceType: body.sourceType,
      preferChannelKey: body.preferChannelKey,
      manualTranscript: body.manualTranscript,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    const report = await prisma.postLiveOptimization.findUnique({ where: { id } });
    return apiSuccess({ report }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
