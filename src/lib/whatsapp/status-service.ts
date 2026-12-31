import { prisma } from "@/lib/db";
import { MetaParsedStatus } from "./parser";
import { WhatsAppQueueStatus } from "@prisma/client";
import { refreshCampaignProgress } from "./campaign-runner";

/**
 * Handles message delivery status callbacks from Meta WhatsApp Cloud API.
 * Matches queue records via stored `messageId` (wamid) and updates linked
 * campaign recipient records idempotently.
 */
export async function processWhatsAppStatusUpdate(statusEvent: MetaParsedStatus) {
  const { wamId, recipientPhone, status, timestamp, errorCode, errorMessage } = statusEvent;

  try {
    const queueStatusMap: Record<string, WhatsAppQueueStatus> = {
      sent: WhatsAppQueueStatus.SENT,
      delivered: WhatsAppQueueStatus.DELIVERED,
      read: WhatsAppQueueStatus.READ,
      failed: WhatsAppQueueStatus.FAILED,
    };

    const targetStatus = queueStatusMap[status];

    let matchedQueueId: string | null = null;
    if (targetStatus && wamId) {
      const queueItem = await prisma.whatsAppMessageQueue.findFirst({
        where: {
          OR: [
            { providerResponse: { path: ["messageId"], equals: wamId } },
            { providerResponse: { path: ["id"], equals: wamId } },
            { idempotencyKey: { contains: wamId } },
          ],
        },
        select: { id: true, status: true },
      });

      if (queueItem) {
        matchedQueueId = queueItem.id;
        // Idempotent progression: do not regress DELIVERED/READ back to SENT
        const rank: Record<string, number> = {
          PENDING: 0,
          PROCESSING: 1,
          SENT: 2,
          DELIVERED: 3,
          READ: 4,
          FAILED: 5,
          SKIPPED: 5,
        };
        const currentRank = rank[queueItem.status] ?? 0;
        const nextRank = rank[targetStatus] ?? 0;
        if (nextRank >= currentRank) {
          await prisma.whatsAppMessageQueue.update({
            where: { id: queueItem.id },
            data: {
              status: targetStatus,
              ...(status === "delivered" && { deliveredAt: timestamp }),
              ...(status === "failed" && {
                failedAt: timestamp,
                errorMessage: errorMessage || `Meta error code: ${errorCode || "UNKNOWN"}`,
              }),
            },
          });
        }
      }
    }

    if (targetStatus) {
      const recipient = matchedQueueId
        ? await prisma.whatsAppCampaignRecipient.findFirst({
            where: { queueMessageId: matchedQueueId },
          })
        : await prisma.whatsAppCampaignRecipient.findFirst({
            where: {
              OR: [
                { queueMessageId: wamId },
                { phone: recipientPhone },
              ],
            },
            orderBy: { createdAt: "desc" },
          });

      if (recipient) {
        await prisma.whatsAppCampaignRecipient.update({
          where: { id: recipient.id },
          data: {
            status: targetStatus,
            ...(status === "delivered" && { deliveredAt: timestamp }),
            ...(status === "failed" && { errorMessage: errorMessage || `Error ${errorCode}` }),
          },
        });
        // Roll the webhook update up into the campaign's live counters, and
        // auto-complete / auto-pause as needed.
        await refreshCampaignProgress(recipient.campaignId).catch((e) =>
          console.warn("[WHATSAPP_STATUS_PROGRESS_WARN]", e)
        );
      }
    }

    return { success: true, matchedQueueId };
  } catch (err) {
    console.error("[WHATSAPP_STATUS_UPDATE_ERROR]", err);
    return { success: false, error: err };
  }
}
