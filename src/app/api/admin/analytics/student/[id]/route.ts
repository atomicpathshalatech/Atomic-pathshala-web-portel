import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getStudentIntelligenceProfile } from "@/lib/analytics/student-analytics";
import type { DateRangePreset } from "@/lib/analytics/ist-dates";

const ADMIN_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "COORDINATOR"]);

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!session?.user || !role || !ADMIN_ROLES.has(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const range = (sp.get("range") || "last_30_days") as DateRangePreset;
  const from = sp.get("from") || undefined;
  const to = sp.get("to") || undefined;

  const profile = await getStudentIntelligenceProfile(params.id, range, from, to);
  if (!profile) {
    return NextResponse.json({ error: "Student not found" }, { status: 404 });
  }

  return NextResponse.json(profile);
}
