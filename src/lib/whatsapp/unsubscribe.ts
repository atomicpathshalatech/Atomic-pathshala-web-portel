import "server-only";
import { prisma } from "@/lib/db";
import { getAppBaseUrl } from "@/lib/email/app-url";

/**
 * Phase 7 — one-click unsubscribe for email/SMS campaigns.
 *
 * Reuses the recipient's tracking token (no phone/name in the link) and the
 * existing opt-out mechanism: the matched contact's status becomes OPTED_OUT, so
 * it is excluded from every future promotion (WhatsApp, email and SMS alike).
 */
export function getUnsubscribeUrl(token: string): string {
  return `${getAppBaseUrl()}/u/${token}`;
}

/** Append a plain unsubscribe footer to a campaign email body. */
export function appendUnsubscribeFooter(html: string, token: string): string {
  const url = getUnsubscribeUrl(token);
  const footer = `<hr style="margin-top:24px;border:none;border-top:1px solid #e5e7eb" /><p style="font-size:12px;color:#6b7280;margin-top:12px">You are receiving this because you opted in to updates from Atomic Pathshala. <a href="${url}" style="color:#6b7280;text-decoration:underline">Unsubscribe</a>.</p>`;
  return `${html}${footer}`;
}

/** Opt a recipient's contact out. Returns true if a contact was opted out. */
export async function unsubscribeByToken(token: string): Promise<boolean> {
  const recipient = await prisma.whatsAppCampaignRecipient.findUnique({
    where: { trackingToken: token },
    select: { contactId: true, phone: true },
  });
  if (!recipient) return false;

  if (recipient.contactId) {
    await prisma.whatsAppContact.update({
      where: { id: recipient.contactId },
      data: { status: "OPTED_OUT" },
    });
    return true;
  }
  // No linked contact row — opt out by phone if one exists.
  const updated = await prisma.whatsAppContact.updateMany({
    where: { phone: recipient.phone },
    data: { status: "OPTED_OUT" },
  });
  return updated.count > 0;
}
