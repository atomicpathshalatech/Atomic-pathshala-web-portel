import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { materializeCampaignChunk } from "@/lib/whatsapp/campaign-runner";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CAMPAIGN_MANAGE);

    const campaign = await prisma.whatsAppCampaign.findUnique({ where: { id: params.id } });
    if (!campaign) return apiError("Campaign not found", 404);

    if (campaign.status === "RUNNING" || campaign.status === "COMPLETED") {
      return apiError(`Campaign is already in status ${campaign.status}`, 400);
    }

    // Atomically claim the campaign so a second press can never start a second
    // run. We stamp who pressed Send + when: that pair is the human-send
    // authorization reused for every background chunk. Enqueue state is reset so
    // the worker builds the recipient list from the start, in chunks.
    const startedAt = new Date();
    const claim = await prisma.whatsAppCampaign.updateMany({
      where: { id: params.id, status: { notIn: ["RUNNING", "COMPLETED"] } },
      data: {
        status: "RUNNING",
        startedAt,
        startedById: session.user.id,
        enqueueCursor: null,
        enqueueComplete: false,
        pausedReason: null,
        completedAt: null,
      },
    });
    if (claim.count === 0) {
      return apiError("Campaign is already running", 400);
    }

    // Enqueue the FIRST chunk inline so small lists feel instant and finish in
    // this request; the queue-worker cron continues any remaining chunks in the
    // background (no timeout on a 10,000-row list).
    const first = await materializeCampaignChunk(params.id).catch((e) => {
      console.error("[CAMPAIGN_SEND_FIRST_CHUNK]", e);
      return { enqueued: 0, done: false };
    });

    return apiSuccess({
      success: true,
      campaignId: params.id,
      firstChunkQueued: first.enqueued,
      enqueueComplete: first.done,
      message: first.done
        ? `Campaign started. ${first.enqueued} recipients queued for dispatch.`
        : `Campaign started. First ${first.enqueued} queued; the rest are being queued in the background.`,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
