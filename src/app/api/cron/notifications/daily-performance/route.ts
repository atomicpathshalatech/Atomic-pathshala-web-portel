import { NextRequest, NextResponse } from "next/server";
import { sendDailyPerformanceReports } from "@/lib/notifications/performanceReport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily performance report (Part E) — 22:00 IST / 16:30 UTC (see vercel.json).
 * Aggregates each active student's real recorded activity for today and sends
 * an honest summary (zeros when there was no activity). Delivered LOW priority
 * so push respects quiet hours while the in-app record always lands.
 */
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
    const result = await sendDailyPerformanceReports();
    return NextResponse.json({ success: true, ...result, timestamp: new Date().toISOString() });
  } catch (error: any) {
    console.error("[Cron Daily-Performance Error]", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Internal Error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
