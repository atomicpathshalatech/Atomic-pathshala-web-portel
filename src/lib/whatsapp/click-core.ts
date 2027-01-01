import crypto from "crypto";

/**
 * Pure click-tracking helpers — no prisma, no "server-only", no path aliases —
 * so they can be unit-tested directly (same pattern as send-gate-core). The
 * runtime module (click-tracking.ts) imports these, so the tests exercise the
 * exact code the app ships.
 */

/** Unguessable, URL-safe token (~24 chars). */
export function generateTrackingToken(): string {
  return crypto.randomBytes(18).toString("base64url");
}

/** The tracked link for a token. No phone/name is ever in it. */
export function trackedLink(base: string, token: string): string {
  return `${base.replace(/\/$/, "")}/r/${token}`;
}

/**
 * Bots, link previews and in-app/email scanners open the link without a human
 * tapping it. We still record the row but never count it or touch the CRM.
 */
const BOT_UA_RE =
  /bot|crawler|spider|crawling|facebookexternalhit|facebot|whatsapp|telegrambot|slackbot|slack-imgproxy|discordbot|twitterbot|linkedinbot|embedly|quora link preview|pinterest|redditbot|applebot|googlebot|bingbot|yandex|baiduspider|duckduckbot|curl|wget|python-requests|python-urllib|go-http-client|headlesschrome|phantomjs|preview|scanner|proofpoint|barracuda|mimecast|microsoft office|ms-office|outlook/i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return true; // no UA at all is almost always an automated fetch
  return BOT_UA_RE.test(ua);
}
