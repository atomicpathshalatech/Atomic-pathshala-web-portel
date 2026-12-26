import { NextRequest, NextResponse } from "next/server";
import { generateDailyTargetsForAllActiveStudents } from "@/lib/notifications/dailyTargetEngine";
import { processDailyMotivationRotation } from "@/lib/notifications/scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Daily morning notification (08:00 IST / 02:30 UTC — see vercel.json crons).
 *
 * Sends each active, enrolled student their personalized "today" push:
 *  - today's targets built from their real batch classes / tests / DPPs
 *    (dailyTargetEngine, scoped to ACTIVE enrollments only), and
 *  - the rotating daily-motivation message.
 *
 * This is the reliable, cron-driven replacement for the old behavior where the
 * morning digest only ran if the once-a-day queue cron happened to be called
 * with ?dailyTargets=true (it never was). Delivery still flows through the
 * central engine, so per-student targeting, preferences, quiet hours and
 * idempotency all apply.
 *
 * NOTE: The richer Part D morning class schedule and the Part E/F daily &
 * weekly performance reports are Phase 2 and are intentionally not here yet.
 */
function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  // Fail closed in production: an unset secret must not leave the route open.
  if (!secret) return process.env.NODE_ENV !== "production";
  const auth = req.headers.get("authorization");
  return auth === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  try {
    const dailyTargetsSent = await generateDailyTargetsForAllActiveStudents();

    let dailyMotivation: { sent: boolean; message?: string } | null = null;
    try {
      dailyMotivation = await processDailyMotivationRotation();
    } catch (motivationErr: any) {
      console.error("[Cron Daily-Morning Motivation Error]", motivationErr);
      dailyMotivation = { sent: false, message: motivationErr?.message || "motivation failed" };
    }

    return NextResponse.json({
      success: true,
      dailyTargetsSent,
      dailyMotivation,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("[Cron Daily-Morning Error]", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Internal Error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
