import { NextRequest, NextResponse } from "next/server";
import { recordClickByToken } from "@/lib/whatsapp/click-tracking";
import { getAppBaseUrl } from "@/lib/email/app-url";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Phase 5 — public tracked-link redirect. No login required.
 *
 * - Records the click (best-effort) and redirects immediately.
 * - If saving fails, the student still reaches the page.
 * - The destination is ALWAYS the address saved on the campaign, never read
 *   from the URL (no open-redirect).
 */
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  const token = (params?.token || "").trim();
  const fallback = getAppBaseUrl();

  if (!token) {
    return NextResponse.redirect(fallback, { status: 302 });
  }

  let destination = fallback;
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      null;
    const result = await recordClickByToken(token, {
      userAgent: req.headers.get("user-agent"),
      ip,
    });
    if (result?.destination) destination = result.destination;
  } catch {
    // Swallow — the redirect is more important than the record.
  }

  return NextResponse.redirect(destination, { status: 302 });
}
