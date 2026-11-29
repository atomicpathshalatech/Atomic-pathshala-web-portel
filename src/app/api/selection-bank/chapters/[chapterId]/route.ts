import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getChapterDetail } from "@/lib/selection-bank/selection-bank-service";

export async function GET(
  _req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canRead = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
  if (!canRead) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const chapter = await getChapterDetail(params.chapterId);
  if (!chapter) {
    return NextResponse.json({ error: "Chapter not found" }, { status: 404 });
  }

  return NextResponse.json({ success: true, chapter });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canUpdate = await hasPermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);
  if (!canUpdate) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const updated = await prisma.selectionBankChapter.update({
      where: { id: params.chapterId },
      data: {
        ...(body.title !== undefined ? { title: String(body.title).trim() } : {}),
        ...(body.titleHindi !== undefined ? { titleHindi: body.titleHindi ? String(body.titleHindi).trim() : null } : {}),
        ...(body.chapterNumber !== undefined ? { chapterNumber: Number(body.chapterNumber) } : {}),
        ...(body.order !== undefined ? { order: Number(body.order) } : {}),
        ...(body.ncertReference !== undefined ? { ncertReference: body.ncertReference ? String(body.ncertReference).trim() : null } : {}),
        ...(body.classLevel !== undefined ? { classLevel: body.classLevel ? String(body.classLevel).trim() : null } : {}),
      },
    });
    return NextResponse.json({ success: true, chapter: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update chapter" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canDelete = await hasPermission(session.user.id, PERMISSIONS.QUESTION_DELETE);
  if (!canDelete) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await prisma.selectionBankChapter.update({
    where: { id: params.chapterId },
    data: { isActive: false },
  });
  return NextResponse.json({ success: true });
}
