import "server-only";
import crypto from "crypto";
import { prisma } from "@/lib/db";
import { getAppBaseUrl } from "@/lib/email/app-url";
import { generateTrackingToken, trackedLink, isBotUserAgent } from "./click-core";

// Re-export the pure helpers so existing importers keep working.
export { generateTrackingToken, isBotUserAgent };

/**
 * Phase 5 — click tracking.
 *
 * Each recipient gets an unguessable random token. The only link a student ever
 * sees is `<base>/r/<token>` — no phone number or name in it. The /r route looks
 * the token up, records the click, and redirects to the destination stored on
 * the CAMPAIGN (never a destination read from the URL). A forwarded link can be
 * tapped by someone else, so we say "link sent to X was opened", not "X clicked".
 *
 * The pure helpers (token, bot detection, link building) live in ./click-core
 * so they can be unit-tested without prisma.
 */

/** The tracked link for a token, used in email/SMS and as the WhatsApp button suffix base. */
export function trackedLinkForToken(token: string): string {
  return trackedLink(getAppBaseUrl(), token);
}

function hashIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const salt = process.env.NEXTAUTH_SECRET || process.env.CRON_SECRET || "ap-click-salt";
  return crypto.createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

export interface ClickResult {
  /** Where to send the student — always from the campaign, never from the URL. */
  destination: string;
  campaignName: string;
  recipientName: string | null;
}

/**
 * Record a click for a token and return where to redirect. Resilient: callers
 * must redirect even if this throws. On the FIRST real (non-bot) click it links
 * the click to the CRM (Phase 6). Never reads the destination from the request.
 */
export async function recordClickByToken(
  token: string,
  meta: { userAgent?: string | null; ip?: string | null }
): Promise<ClickResult | null> {
  const recipient = await prisma.whatsAppCampaignRecipient.findUnique({
    where: { trackingToken: token },
    select: {
      id: true,
      name: true,
      phone: true,
      contactId: true,
      firstClickAt: true,
      leadId: true,
      campaign: {
        select: { id: true, name: true, buttonUrl: true, campaignType: true, channels: true },
      },
    },
  });

  if (!recipient || !recipient.campaign) return null;

  // Destination comes ONLY from the campaign. If none is set, send them home.
  const destination = recipient.campaign.buttonUrl?.trim() || getAppBaseUrl();
  const bot = isBotUserAgent(meta.userAgent);

  // Audit row (best-effort; never blocks the redirect).
  try {
    await prisma.whatsAppLinkClick.create({
      data: {
        recipientId: recipient.id,
        campaignId: recipient.campaign.id,
        userAgent: meta.userAgent?.slice(0, 500) || null,
        ipHash: hashIp(meta.ip),
        isBot: bot,
      },
    });
  } catch {
    /* ignore — redirect must still happen */
  }

  if (!bot) {
    const isFirstRealClick = !recipient.firstClickAt;
    try {
      await prisma.whatsAppCampaignRecipient.update({
        where: { id: recipient.id },
        data: {
          clickCount: { increment: 1 },
          lastClickAt: new Date(),
          ...(isFirstRealClick ? { firstClickAt: new Date() } : {}),
        },
      });
    } catch {
      /* ignore */
    }

    if (isFirstRealClick) {
      // Link the click to the CRM (find/create lead, activity, score, follow-up).
      try {
        const { handleCampaignClick } = await import("@/lib/crm/link-click-crm");
        await handleCampaignClick({
          recipientId: recipient.id,
          phone: recipient.phone,
          name: recipient.name,
          campaignId: recipient.campaign.id,
          campaignName: recipient.campaign.name,
          channels: recipient.campaign.channels,
          destination,
        });
      } catch (err) {
        console.warn("[click-tracking] CRM link failed:", err);
      }
    }
  }

  return { destination, campaignName: recipient.campaign.name, recipientName: recipient.name };
}
