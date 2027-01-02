import { NextRequest, NextResponse } from "next/server";
import { unsubscribeByToken } from "@/lib/whatsapp/unsubscribe";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Phase 7 — public one-click unsubscribe. No login required. Opts the contact
 * out of all promotions and shows a simple confirmation page.
 */
export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  const token = (params?.token || "").trim();
  let ok = false;
  try {
    if (token) ok = await unsubscribeByToken(token);
  } catch {
    ok = false;
  }

  const message = ok
    ? "You have been unsubscribed. You will no longer receive promotional messages from Atomic Pathshala."
    : "We could not process this unsubscribe link. Please contact us if you keep receiving messages.";

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Unsubscribe — Atomic Pathshala</title></head><body style="font-family:system-ui,sans-serif;background:#f9fafb;margin:0;padding:48px 16px"><div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;text-align:center"><h1 style="font-size:18px;color:#111827;margin:0 0 12px">Atomic Pathshala</h1><p style="font-size:15px;color:#374151;line-height:1.5;margin:0">${message}</p></div></body></html>`;

  return new NextResponse(html, {
    status: ok ? 200 : 400,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}
