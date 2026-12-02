import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getStaffIntelligenceOverview } from "@/lib/analytics/staff-analytics";
import type { DateRangePreset } from "@/lib/analytics/ist-dates";

const ADMIN_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "COORDINATOR"]);

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!session?.user || !role || !ADMIN_ROLES.has(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const range = (sp.get("range") || "last_30_days") as DateRangePreset;
  const roleFilter = sp.get("role") || undefined;
  const from = sp.get("from") || undefined;
  const to = sp.get("to") || undefined;

  const data = await getStaffIntelligenceOverview(range, roleFilter, from, to);
  return NextResponse.json(data);
}
