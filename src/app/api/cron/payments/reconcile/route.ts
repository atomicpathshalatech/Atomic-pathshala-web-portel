import { NextRequest, NextResponse } from "next/server";
import { isCashfreeConfigured } from "@/lib/payments/cashfree";
import { reconcileCashfree } from "@/server/services/commerce-order-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Same convention as the other crons: Bearer CRON_SECRET; always closed in production without it. */
function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/** Every 10 minutes: finishes payments and refunds whose Cashfree message never arrived. */
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  if (!isCashfreeConfigured()) return NextResponse.json({ success: true, skipped: "Cashfree is not configured" });
  try {
    const result = await reconcileCashfree();
    if (result.errors.length) console.error("[cron/payments/reconcile]", result.errors);
    return NextResponse.json({ success: true, ...result, errors: result.errors.length });
  } catch (error) {
    console.error("[cron/payments/reconcile] failed:", error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
