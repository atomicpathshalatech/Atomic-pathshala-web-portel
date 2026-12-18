import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { syncChannelPlaylists } from "@/lib/ai-studio/postlive/import";

const syncSchema = z.object({ channelKey: z.enum(["APP", "MAIN"]) });

/** §5 — the saved Playlist Library. */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const channelKey = req.nextUrl.searchParams.get("channelKey") || undefined;
    const playlists = await prisma.youtubePlaylistRef.findMany({
      where: channelKey ? { channelKey } : {},
      orderBy: [{ channelKey: "asc" }, { title: "asc" }],
    });
    return apiSuccess({ playlists });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Sync a connected channel's playlists (read-only on YouTube). */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const body = syncSchema.parse(await req.json());
    const result = await syncChannelPlaylists({ channelKey: body.channelKey, userId: session.user.id });
    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err);
  }
}
