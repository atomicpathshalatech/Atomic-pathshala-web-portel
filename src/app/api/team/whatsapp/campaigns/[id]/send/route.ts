import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { WhatsAppMessageType, WhatsAppQueueStatus } from "@prisma/client";
import { queueWhatsAppMessage } from "@/lib/whatsapp/engine";
import { authorizationFor } from "@/lib/messaging/send-gate";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CAMPAIGN_MANAGE);

    const campaign = await prisma.whatsAppCampaign.findUnique({
      where: { id: params.id },
    });

    if (!campaign) {
      return apiError("Campaign not found", 404);
    }

    if (campaign.status === "RUNNING" || campaign.status === "COMPLETED") {
      return apiError(`Campaign is already in status ${campaign.status}`, 400);
    }

    // Atomically claim campaign to prevent duplicate concurrent sends
    const claim = await prisma.whatsAppCampaign.updateMany({
      where: { id: params.id, status: { notIn: ["RUNNING", "COMPLETED"] } },
      data: {
        status: "RUNNING",
        startedAt: new Date(),
      },
    });
    if (claim.count === 0) {
      return apiError(`Campaign is already in status ${campaign.status}`, 400);
    }

    // Query all matching target contacts. Phase 3: a broadcast only goes to
    // contacts that have permission — an explicit consent record OR a linked
    // student (registration = consent). No-permission contacts stay in the list
    // but are never queued, because Meta requires opt-in before messaging.
    const where: any = {
      status: "ACTIVE",
      OR: [{ consentSource: { not: null } }, { studentId: { not: null } }],
    };
    if (campaign.targetBatchId) where.batchId = campaign.targetBatchId;
    if (Array.isArray(campaign.targetTags) && campaign.targetTags.length > 0) {
      where.tags = { hasSome: campaign.targetTags };
    }

    const contacts = await prisma.whatsAppContact.findMany({
      where,
      select: { id: true, name: true, phone: true },
    });

    let queuedCount = 0;

    // This endpoint IS the human pressing Send. Stamp every queued message with
    // the staff member's id and the press time so the human-send gate lets them
    // through (campaigns are the authorized path).
    const authorization = authorizationFor(session.user.id);

    for (const contact of contacts) {
      const idempotencyKey = `campaign:${campaign.id}:contact:${contact.id}`;

      // Enqueue message into central WhatsApp engine
      const queueRes = await queueWhatsAppMessage({
        recipientPhone: contact.phone,
        recipientName: contact.name,
        messageType: WhatsAppMessageType.CAMPAIGN_BROADCAST,
        templateName: campaign.templateName,
        templateData: campaign.templateParams as any,
        bodyText: `Broadcast from campaign ${campaign.name}`,
        idempotencyKey,
        sendAuthorization: authorization,
        metadata: {
          campaignId: campaign.id,
          contactId: contact.id,
        },
      });

      // Insert or upsert recipient record
      await prisma.whatsAppCampaignRecipient.upsert({
        where: {
          campaignId_phone: {
            campaignId: campaign.id,
            phone: contact.phone,
          },
        },
        update: {
          queueMessageId: queueRes?.queueItem?.id || null,
          status: WhatsAppQueueStatus.PENDING,
        },
        create: {
          campaignId: campaign.id,
          contactId: contact.id,
          phone: contact.phone,
          name: contact.name,
          queueMessageId: queueRes?.queueItem?.id || null,
          status: WhatsAppQueueStatus.PENDING,
        },
      });

      queuedCount++;
    }

    // Update campaign totalAudience and sentCount target
    await prisma.whatsAppCampaign.update({
      where: { id: params.id },
      data: {
        totalAudience: queuedCount,
      },
    });

    return apiSuccess({
      success: true,
      campaignId: campaign.id,
      queuedRecipients: queuedCount,
      message: `Campaign started. ${queuedCount} recipients queued for dispatch.`,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
