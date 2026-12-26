import { NextRequest, NextResponse } from "next/server";
import { sendWeeklyPerformanceReports } from "@/lib/notifications/performanceReport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Weekly performance report (Part F) — Sunday 20:00 IST / 14:30 UTC Sunday
 * (see vercel.json). Aggregates the last 7 IST days of real activity per active
 * student, compares accuracy with the previous 7 days, and sends an honest
 * weekly summary (zeros when there was no activity). LOW priority so push
 * respects quiet hours while the in-app record always lands.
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
    const result = await sendWeeklyPerformanceReports();
    return NextResponse.json({ success: true, ...result, timestamp: new Date().toISOString() });
  } catch (error: any) {
    console.error("[Cron Weekly-Performance Error]", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Internal Error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
