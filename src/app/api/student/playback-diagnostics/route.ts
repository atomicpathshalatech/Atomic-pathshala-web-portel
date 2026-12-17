import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Receives non-sensitive playback diagnostics (errors, recovery attempts,
 * reinits) from the Android WebView / web player for server-side log
 * correlation. Never stores PII, passwords, or signed URLs.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const session = await getServerSession(authOptions).catch(() => null);
    const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : undefined);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : undefined);

    console.info(
      "[playback-diag]",
      JSON.stringify({
        sessionId: clip(body.sessionId, 40),
        videoId: clip(body.videoId, 64),
        mode: body.mode === "live" ? "live" : "recorded",
        event: clip(body.event, 32),
        positionSec: num(body.positionSec),
        durationSec: num(body.durationSec),
        networkType: clip(body.networkType, 32),
        errorCode: clip(String(body.errorCode ?? ""), 32),
        errorMessage: clip(body.errorMessage, 240),
        adapter: clip(body.adapter, 24),
        userId: (session?.user as { id?: string } | undefined)?.id ?? null,
        ua: clip(request.headers.get("user-agent"), 160),
      })
    );
  } catch {
    // diagnostics endpoint must never fail
  }
  return NextResponse.json({ ok: true });
}
