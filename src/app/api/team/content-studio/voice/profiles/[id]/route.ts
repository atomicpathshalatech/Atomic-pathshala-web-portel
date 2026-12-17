import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";

/** Full voice memory for one profile: settings, reference samples, A/B tests,
 *  pronunciation, and generation history (voiceovers produced with this voice). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_VOICE);

    const profile = await prisma.voiceProfile.findUnique({
      where: { id: params.id },
      include: {
        samples: { orderBy: { createdAt: "asc" } },
        testSamples: { orderBy: { createdAt: "desc" }, take: 20 },
      },
    });
    if (!profile) return apiError("Voice profile not found", 404);

    const voiceovers = await prisma.voiceoverProject.findMany({
      where: { voiceProfileId: params.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        projectId: true,
        title: true,
        provider: true,
        model: true,
        totalDurationMs: true,
        createdAt: true,
        _count: { select: { segments: true } },
      },
    });

    return apiSuccess({ profile, history: voiceovers });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Remove a reference sample (does not delete the already-trained clone). */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_VOICE);

    const sampleId = req.nextUrl.searchParams.get("sampleId");
    if (!sampleId) return apiError("sampleId query param is required", 400);

    const deleted = await prisma.voiceProfileSample.deleteMany({
      where: { id: sampleId, voiceProfileId: params.id },
    });
    if (deleted.count === 0) return apiError("Sample not found", 404);

    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
