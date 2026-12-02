import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { restoreChapter } from "@/lib/academic/deletion-service";

const ALLOWED_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "COORDINATOR"]);

export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions);
  const userId = (session?.user as { id?: string } | undefined)?.id;
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!userId || !role || !ALLOWED_ROLES.has(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const result = await restoreChapter(params.id, userId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error || "Cannot restore" }, { status: result.status || 404 });
  }

  return NextResponse.json({ ok: true, chapter: result.chapter });
}
