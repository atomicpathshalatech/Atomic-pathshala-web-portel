import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { bulkDeleteChapters } from "@/lib/academic/deletion-service";

const ALLOWED_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "COORDINATOR"]);

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const userId = (session?.user as { id?: string } | undefined)?.id;
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!userId || !role || !ALLOWED_ROLES.has(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const chapterIds = Array.isArray(body?.chapterIds)
    ? body.chapterIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0)
    : [];

  if (chapterIds.length === 0) {
    return NextResponse.json({ error: "chapterIds array is required" }, { status: 400 });
  }

  const results = await bulkDeleteChapters(chapterIds, userId);
  return NextResponse.json({ ok: true, results });
}
