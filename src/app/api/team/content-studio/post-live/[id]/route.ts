import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

// Free-text fields the admin may edit, plus per-section approval state.
const patchSchema = z.object({
  proposedDescription: z.string().max(20000).optional(),
  chapters: z.any().optional(),
  tagsIntelligence: z.any().optional(),
  repurposeClips: z.any().optional(),
  playlistRecommendation: z.any().optional(),
  itemApprovals: z.record(z.any()).optional(),
});

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const report = await prisma.postLiveOptimization.findUnique({ where: { id: params.id } });
    if (!report) return apiError("Report not found.", 404);
    return apiSuccess({ report });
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
    const data: Prisma.PostLiveOptimizationUncheckedUpdateInput = {};
    if (body.proposedDescription !== undefined) data.proposedDescription = body.proposedDescription;
    if (body.chapters !== undefined) data.chapters = body.chapters as Prisma.InputJsonValue;
    if (body.tagsIntelligence !== undefined) data.tagsIntelligence = body.tagsIntelligence as Prisma.InputJsonValue;
    if (body.repurposeClips !== undefined) data.repurposeClips = body.repurposeClips as Prisma.InputJsonValue;
    if (body.playlistRecommendation !== undefined) data.playlistRecommendation = body.playlistRecommendation as Prisma.InputJsonValue;
    if (body.itemApprovals !== undefined) data.itemApprovals = body.itemApprovals as Prisma.InputJsonValue;

    const report = await prisma.postLiveOptimization.update({ where: { id: params.id }, data });
    return apiSuccess({ report });
  } catch (err) {
    return handleApiError(err);
  }
}
