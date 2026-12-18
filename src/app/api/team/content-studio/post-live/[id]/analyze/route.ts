import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { reanalyzePostLiveVideo } from "@/lib/ai-studio/postlive/report-engine";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z.object({
  manualTranscript: z.string().max(200000).optional(),
});

/** Re-run the full analysis for an existing report in place (e.g. after pasting a transcript). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json().catch(() => ({})));
    const { id } = await reanalyzePostLiveVideo({
      reportId: params.id,
      manualTranscript: body.manualTranscript,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    const report = await prisma.postLiveOptimization.findUnique({ where: { id } });
    return apiSuccess({ report });
  } catch (err) {
    return handleApiError(err);
  }
}
