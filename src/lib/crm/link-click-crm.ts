import "server-only";
import { prisma } from "@/lib/db";
import {
  CRMActivityType,
  CRMLeadPriority,
  CRMLeadSource,
  CRMFollowUpType,
} from "@prisma/client";
import { normalizePhoneNumber, generateLeadCode } from "./crm-service";

/**
 * Phase 6 — turn a tracked-link click into a CRM lead + timeline entry.
 *
 * Called once, on a recipient's FIRST real (non-bot) click. It finds the lead by
 * phone (or creates one, no duplicates), records a LINK_CLICKED activity, raises
 * the score/priority (never downwards), tags the lead with the campaign, and
 * creates a single "Call this student" follow-up per campaign — unless the
 * person is already a converted (paying) student.
 */

export interface CampaignClickInput {
  recipientId: string;
  phone: string;
  name: string | null;
  campaignId: string;
  campaignName: string;
  channels: string[];
  destination: string;
}

const PRIORITY_RANK: Record<string, number> = {
  [CRMLeadPriority.COLD]: 1,
  [CRMLeadPriority.WARM]: 2,
  [CRMLeadPriority.HOT]: 3,
};

/** A payment / checkout / enrol destination means buying intent → HOT. */
function isPaymentDestination(url: string): boolean {
  return /checkout|payment|\/pay\b|\bpay\b|buy|enroll|enrol|subscribe|razorpay|cashfree|admission/i.test(
    url
  );
}

/** WhatsApp click → WHATSAPP source; email/SMS have no dedicated enum → OTHER. */
function sourceForChannels(channels: string[]): CRMLeadSource {
  if (channels?.includes("WHATSAPP")) return CRMLeadSource.WHATSAPP;
  return CRMLeadSource.OTHER;
}

/** Only ever raise priority, never lower it. */
function raisePriority(current: CRMLeadPriority, target: CRMLeadPriority): CRMLeadPriority {
  return (PRIORITY_RANK[target] ?? 0) > (PRIORITY_RANK[current] ?? 0) ? target : current;
}

export async function handleCampaignClick(input: CampaignClickInput): Promise<{ leadId: string } | null> {
  const { cleanPhone, phone } = normalizePhoneNumber(input.phone);
  const payment = isPaymentDestination(input.destination);
  const scoreDelta = payment ? 20 : 10;
  const channelSource = sourceForChannels(input.channels);
  const followUpTitle = `Call — opened "${input.campaignName}"`;
  const activityTitle = `Link sent to ${input.name || phone} was opened`;
  const activityDesc = `Campaign "${input.campaignName}" · ${new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
  })}`;

  // Find the lead by phone (no duplicates). Skip soft-deleted.
  let lead = await prisma.cRMLead.findFirst({
    where: { cleanPhone, deletedAt: null },
    select: { id: true, priority: true, score: true, tags: true, isConverted: true, status: true },
  });

  if (!lead) {
    const leadCode = await generateLeadCode();
    const created = await prisma.cRMLead.create({
      data: {
        leadCode,
        name: input.name || phone,
        phone,
        cleanPhone,
        source: channelSource,
        priority: payment ? CRMLeadPriority.HOT : CRMLeadPriority.WARM,
        score: Math.min(100, scoreDelta),
        campaignName: input.campaignName,
        firstTouchSource: `CAMPAIGN:${channelSource}`,
        lastTouchSource: `CAMPAIGN:${channelSource}`,
        lastContactedAt: new Date(),
        tags: [input.campaignName],
      },
      select: { id: true, priority: true, score: true, tags: true, isConverted: true, status: true },
    });
    lead = created;
  } else {
    const nextPriority = raisePriority(
      lead.priority,
      payment ? CRMLeadPriority.HOT : CRMLeadPriority.WARM
    );
    const tags = Array.from(new Set([...(lead.tags || []), input.campaignName]));
    await prisma.cRMLead.update({
      where: { id: lead.id },
      data: {
        priority: nextPriority,
        score: Math.min(100, lead.score + scoreDelta),
        tags,
        lastTouchSource: `CAMPAIGN:${channelSource}`,
        lastContactedAt: new Date(),
      },
    });
  }

  // Timeline entry.
  await prisma.cRMLeadActivity.create({
    data: {
      leadId: lead.id,
      type: CRMActivityType.LINK_CLICKED,
      title: activityTitle,
      description: activityDesc,
      metadata: {
        campaignId: input.campaignId,
        campaignName: input.campaignName,
        channels: input.channels,
        payment,
      },
    },
  });

  // One "Call this student" follow-up per campaign — but not for a paying student.
  if (!lead.isConverted) {
    const existing = await prisma.cRMLeadFollowUp.findFirst({
      where: { leadId: lead.id, title: followUpTitle },
      select: { id: true },
    });
    if (!existing) {
      await prisma.cRMLeadFollowUp.create({
        data: {
          leadId: lead.id,
          title: followUpTitle,
          description: `Student opened the link from campaign "${input.campaignName}". Call to follow up.`,
          type: CRMFollowUpType.PHONE_CALL,
          priority: payment ? CRMLeadPriority.HOT : CRMLeadPriority.WARM,
          scheduledAt: new Date(),
        },
      });
    }
  }

  // Link the recipient to the lead so the "Clicked a link" view can join them.
  await prisma.whatsAppCampaignRecipient.update({
    where: { id: input.recipientId },
    data: { leadId: lead.id },
  });

  return { leadId: lead.id };
}
