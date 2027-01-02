import { NextRequest, NextResponse } from "next/server";
import { processWhatsAppQueue } from "@/lib/whatsapp/engine";
import { materializeRunningCampaigns } from "@/lib/whatsapp/campaign-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const auth = req.headers.get("authorization");
  return auth === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  try {
    // 1. Continue building any large campaign's recipient list in chunks
    //    (so a 10,000-row Send never times out a single web request).
    const enqueued = await materializeRunningCampaigns();
    // 2. Dispatch due messages (lock + lease, daily cap, pacing).
    const queueResult = await processWhatsAppQueue(50);

    return NextResponse.json({
      success: true,
      enqueued,
      queue: queueResult,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("[CRON_WHATSAPP_QUEUE_WORKER_ERROR]", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Internal Error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
