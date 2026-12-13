import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

/** GET /api/team/ncert/highlights/job/[jobId] — poll batch run progress. */
export async function GET(
  _request: NextRequest,
  { params }: { params: { jobId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("You must be signed in.", 401);
    }
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE);

    const job = await prisma.ncertHighlightJob.findUnique({
      where: { id: params.jobId },
    });
    if (!job) {
      return apiError("Job not found.", 404);
    }

    return apiSuccess({
      jobId: job.id,
      documentId: job.documentId,
      scope: job.scope,
      status: job.status,
      totalPages: job.totalPages,
      processedPages: job.processedPages,
      failedPages: job.failedPages,
      highlightsCreated: job.highlightsCreated,
      errorMessage: job.errorMessage,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
