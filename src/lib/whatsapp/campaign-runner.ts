import { prisma } from "@/lib/db";
import { WhatsAppMessageType, WhatsAppQueueStatus } from "@prisma/client";
import { queueWhatsAppMessage } from "./engine";
import type { SendAuthorization } from "@/lib/messaging/send-gate";

/**
 * Phase 4 — reliable delivery.
 *
 * A campaign's recipient list is built in CHUNKS (here and from the queue-worker
 * cron) so that pressing Send on a list of 10,000 never times out a single web
 * request. Each chunk is enqueued through the normal engine (human-send gate +
 * idempotency), so pressing Send twice can never double-queue a contact.
 */

const DEFAULT_CHUNK = 300;

type CampaignRow = {
  id: string;
  name: string;
  status: string;
  templateName: string;
  templateParams: unknown;
  messageText: string | null;
  targetBatchId: string | null;
  targetTags: string[];
  enqueueCursor: string | null;
  enqueueComplete: boolean;
  startedById: string | null;
  startedAt: Date | null;
};

/** The deliverable audience for a campaign: active, opted-in contacts only. */
function contactWhere(campaign: CampaignRow): Record<string, unknown> {
  const where: Record<string, unknown> = {
    status: "ACTIVE",
    // Phase 3 permission rule — consent on file OR a linked student.
    OR: [{ consentSource: { not: null } }, { studentId: { not: null } }],
  };
  if (campaign.targetBatchId) where.batchId = campaign.targetBatchId;
  if (Array.isArray(campaign.targetTags) && campaign.targetTags.length > 0) {
    where.tags = { hasSome: campaign.targetTags };
  }
  return where;
}

/**
 * Enqueue the next chunk of a RUNNING campaign's recipients. Returns how many
 * were enqueued and whether the list is now fully enqueued. Safe to call
 * repeatedly (cursor + idempotency keys make it resumable and exactly-once).
 */
export async function materializeCampaignChunk(
  campaignId: string,
  chunkSize: number = DEFAULT_CHUNK
): Promise<{ enqueued: number; done: boolean }> {
  const campaign = (await prisma.whatsAppCampaign.findUnique({
    where: { id: campaignId },
    select: {
      id: true,
      name: true,
      status: true,
      templateName: true,
      templateParams: true,
      messageText: true,
      targetBatchId: true,
      targetTags: true,
      enqueueCursor: true,
      enqueueComplete: true,
      startedById: true,
      startedAt: true,
    },
  })) as CampaignRow | null;

  if (!campaign || campaign.status !== "RUNNING" || campaign.enqueueComplete) {
    return { enqueued: 0, done: true };
  }
  // Without a recorded Send authorization we cannot queue anything (the gate
  // would block every row anyway). Leave it for an admin to re-send.
  if (!campaign.startedById || !campaign.startedAt) {
    return { enqueued: 0, done: true };
  }

  const authorization: SendAuthorization = {
    pressedByUserId: campaign.startedById,
    pressedAt: campaign.startedAt,
  };

  const where = contactWhere(campaign);
  if (campaign.enqueueCursor) where.id = { gt: campaign.enqueueCursor };

  const contacts = await prisma.whatsAppContact.findMany({
    where,
    select: { id: true, name: true, phone: true },
    orderBy: { id: "asc" },
    take: chunkSize,
  });

  if (contacts.length === 0) {
    await prisma.whatsAppCampaign.update({
      where: { id: campaignId },
      data: { enqueueComplete: true },
    });
    await refreshCampaignProgress(campaignId);
    return { enqueued: 0, done: true };
  }

  let enqueued = 0;
  for (const contact of contacts) {
    const idempotencyKey = `campaign:${campaign.id}:contact:${contact.id}`;
    const queueRes = await queueWhatsAppMessage({
      recipientPhone: contact.phone,
      recipientName: contact.name,
      messageType: WhatsAppMessageType.CAMPAIGN_BROADCAST,
      templateName: campaign.templateName,
      templateData: (campaign.templateParams as Record<string, unknown>) || null,
      bodyText: campaign.messageText || `Broadcast from campaign ${campaign.name}`,
      idempotencyKey,
      sendAuthorization: authorization,
      metadata: { campaignId: campaign.id, contactId: contact.id },
    });

    await prisma.whatsAppCampaignRecipient.upsert({
      where: { campaignId_phone: { campaignId: campaign.id, phone: contact.phone } },
      update: { queueMessageId: queueRes?.queueItem?.id || null },
      create: {
        campaignId: campaign.id,
        contactId: contact.id,
        phone: contact.phone,
        name: contact.name,
        queueMessageId: queueRes?.queueItem?.id || null,
        status: WhatsAppQueueStatus.PENDING,
      },
    });
    enqueued++;
  }

  const lastId = contacts[contacts.length - 1]!.id;
  const done = contacts.length < chunkSize;
  await prisma.whatsAppCampaign.update({
    where: { id: campaignId },
    data: { enqueueCursor: lastId, ...(done ? { enqueueComplete: true } : {}) },
  });
  await refreshCampaignProgress(campaignId);
  return { enqueued, done };
}

/** Enqueue the next chunk for every RUNNING campaign that is not finished. */
export async function materializeRunningCampaigns(maxChunks: number = 3): Promise<number> {
  const running = await prisma.whatsAppCampaign.findMany({
    where: { status: "RUNNING", enqueueComplete: false },
    select: { id: true },
    take: 10,
  });
  let total = 0;
  for (const c of running) {
    for (let i = 0; i < maxChunks; i++) {
      const { enqueued, done } = await materializeCampaignChunk(c.id);
      total += enqueued;
      if (done) break;
    }
  }
  return total;
}

/**
 * Roll recipient statuses up into the campaign counters, auto-complete when the
 * list is fully enqueued and nothing is left pending, and auto-pause on a high
 * failure rate. Called after enqueue, after a dispatch, and from the webhook.
 */
export async function refreshCampaignProgress(campaignId: string): Promise<void> {
  const grouped = await prisma.whatsAppCampaignRecipient.groupBy({
    by: ["status"],
    where: { campaignId },
    _count: { _all: true },
  });
  const by = (s: string) => grouped.find((g) => g.status === s)?._count._all || 0;

  const sent = by("SENT");
  const delivered = by("DELIVERED");
  const read = by("READ");
  const failed = by("FAILED");
  const pending = by("PENDING") + by("PROCESSING");
  const total = grouped.reduce((a, g) => a + g._count._all, 0);

  const campaign = await prisma.whatsAppCampaign.findUnique({
    where: { id: campaignId },
    select: { status: true, enqueueComplete: true },
  });
  if (!campaign) return;

  const sentLike = sent + delivered + read; // anything that left the system
  const data: Record<string, unknown> = {
    sentCount: sentLike,
    deliveredCount: delivered + read,
    readCount: read,
    failedCount: failed,
    totalAudience: total,
  };

  // Auto-complete once everything is enqueued and nothing is still in flight.
  if (
    campaign.enqueueComplete &&
    pending === 0 &&
    total > 0 &&
    (campaign.status === "RUNNING" || campaign.status === "PAUSED")
  ) {
    data.status = "COMPLETED";
    data.completedAt = new Date();
  }

  // Auto-pause a running campaign if too many messages are failing.
  const handled = sentLike + failed;
  if (campaign.status === "RUNNING" && !data.status && handled >= 20 && failed / handled > 0.3) {
    data.status = "PAUSED";
    data.pausedReason = `Auto-paused: ${Math.round((failed / handled) * 100)}% of ${handled} messages failed.`;
  }

  await prisma.whatsAppCampaign.update({ where: { id: campaignId }, data });
}
