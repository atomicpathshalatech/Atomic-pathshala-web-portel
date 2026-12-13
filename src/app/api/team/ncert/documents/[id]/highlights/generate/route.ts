import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { createHighlightJob, runHighlightJob } from "@/lib/ai-ncert-highlights";

// Batch authoring can take a while on a large document (one AI call per page).
export const maxDuration = 300;

/**
 * POST /api/team/ncert/documents/[id]/highlights/generate
 * Starts a batch NCERT-highlight authoring run for the document. Returns the
 * job id immediately; progress is tracked on the NcertHighlightJob row and
 * broadcast over Pusher (see runHighlightJob).
 *
 * Body (optional): { fromPage?: number, toPage?: number }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("You must be signed in.", 401);
    }
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE);

    const documentId = params.id;
    const document = await prisma.ncertDocument.findUnique({
      where: { id: documentId },
      select: { id: true },
    });
    if (!document) {
      return apiError("NCERT document not found.", 404);
    }

    // Reject a second run while one is already in flight for this document.
    const active = await prisma.ncertHighlightJob.findFirst({
      where: { documentId, status: { in: ["QUEUED", "PROCESSING"] } },
      select: { id: true },
    });
    if (active) {
      return apiError("A highlight generation run is already in progress for this document.", 409, {
        code: "JOB_IN_PROGRESS",
        details: { jobId: active.id },
      });
    }

    const body = await request.json().catch(() => ({}));
    const fromPage = Number.isFinite(body?.fromPage) ? Math.max(1, Math.floor(body.fromPage)) : undefined;
    const toPage = Number.isFinite(body?.toPage) ? Math.max(1, Math.floor(body.toPage)) : undefined;

    const roleName = (session.user as { role?: string }).role;
    const jobParams = { documentId, userId: session.user.id, roleName, fromPage, toPage };

    const job = await createHighlightJob(jobParams);

    // Fire-and-forget: the HTTP response returns now; the run continues on the
    // server and reports progress via the job row + Pusher.
    void runHighlightJob(job.id, jobParams).catch((err) => {
      console.error("[ncert-highlights/generate] job run failed:", err);
    });

    return apiSuccess({ jobId: job.id, totalPages: job.totalPages, status: "QUEUED" }, 202);
  } catch (error) {
    return handleApiError(error);
  }
}
