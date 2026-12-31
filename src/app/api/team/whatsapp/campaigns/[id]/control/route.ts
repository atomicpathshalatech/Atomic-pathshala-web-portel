import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { WhatsAppQueueStatus } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * Phase 4 — Pause / Resume / Cancel a campaign.
 * POST { action: "pause" | "resume" | "cancel" }
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CAMPAIGN_MANAGE);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    const campaign = await prisma.whatsAppCampaign.findUnique({
      where: { id: params.id },
      select: { id: true, status: true },
    });
    if (!campaign) return apiError("Campaign not found", 404);

    if (action === "pause") {
      if (campaign.status !== "RUNNING") return apiError("Only a running campaign can be paused", 400);
      await prisma.whatsAppCampaign.update({
        where: { id: params.id },
        data: { status: "PAUSED", pausedReason: "Paused by staff" },
      });
      return apiSuccess({ status: "PAUSED" });
    }

    if (action === "resume") {
      if (campaign.status !== "PAUSED") return apiError("Only a paused campaign can be resumed", 400);
      await prisma.whatsAppCampaign.update({
        where: { id: params.id },
        data: { status: "RUNNING", pausedReason: null },
      });
      return apiSuccess({ status: "RUNNING" });
    }

    if (action === "cancel") {
      if (campaign.status === "COMPLETED" || campaign.status === "CANCELLED") {
        return apiError(`Campaign is already ${campaign.status}`, 400);
      }
      await prisma.whatsAppCampaign.update({
        where: { id: params.id },
        data: { status: "CANCELLED" },
      });
      // Stop anything still waiting to go out (already-sent messages are kept).
      await prisma.whatsAppMessageQueue.updateMany({
        where: {
          metadata: { path: ["campaignId"], equals: params.id },
          status: { in: [WhatsAppQueueStatus.PENDING, WhatsAppQueueStatus.PROCESSING] },
        },
        data: { status: WhatsAppQueueStatus.CANCELLED, leaseUntil: null },
      });
      await prisma.whatsAppCampaignRecipient.updateMany({
        where: {
          campaignId: params.id,
          status: { in: [WhatsAppQueueStatus.PENDING, WhatsAppQueueStatus.PROCESSING] },
        },
        data: { status: WhatsAppQueueStatus.CANCELLED },
      });
      return apiSuccess({ status: "CANCELLED" });
    }

    return apiError("Unknown action. Use pause, resume or cancel.", 400);
  } catch (error) {
    return handleApiError(error);
  }
}
