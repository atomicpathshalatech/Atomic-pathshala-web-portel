import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import {
  createOrImportChapter,
  listAcademicChaptersForSubject,
  listChaptersBySubject,
} from "@/lib/selection-bank/selection-bank-service";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canRead = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
  if (!canRead) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const subjectId = req.nextUrl.searchParams.get("subjectId");
  if (!subjectId) {
    return NextResponse.json({ error: "subjectId is required" }, { status: 400 });
  }

  const subject = await prisma.selectionBankSubject.findUnique({ where: { id: subjectId } });
  if (!subject) {
    return NextResponse.json({ error: "Subject not found" }, { status: 404 });
  }

  const chapters = await listChaptersBySubject(subjectId);
  const includeAcademic = req.nextUrl.searchParams.get("includeAcademic") === "1";
  const academicChapters = includeAcademic
    ? await listAcademicChaptersForSubject(subject.name)
    : undefined;

  return NextResponse.json({ success: true, subject, chapters, academicChapters });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canCreate = await hasPermission(session.user.id, PERMISSIONS.QUESTION_CREATE);
  if (!canCreate) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const chapter = await createOrImportChapter({
      subjectId: String(body.subjectId || ""),
      title: String(body.title || ""),
      titleHindi: body.titleHindi ? String(body.titleHindi) : undefined,
      chapterNumber: typeof body.chapterNumber === "number" ? body.chapterNumber : undefined,
      order: typeof body.order === "number" ? body.order : undefined,
      ncertReference: body.ncertReference ? String(body.ncertReference) : undefined,
      classLevel: body.classLevel ? String(body.classLevel) : undefined,
      academicChapterId: body.academicChapterId ? String(body.academicChapterId) : undefined,
      isCustom: typeof body.isCustom === "boolean" ? body.isCustom : undefined,
      importAcademicTopics: body.importAcademicTopics !== false,
      createdById: session.user.id,
    });
    return NextResponse.json({ success: true, chapter }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create chapter" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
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
    if (Array.isArray(body.orderedChapterIds)) {
      await prisma.$transaction(
        body.orderedChapterIds.map((id: string, index: number) =>
          prisma.selectionBankChapter.update({
            where: { id },
            data: { order: index + 1 },
          })
        )
      );
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to reorder chapters" },
      { status: 400 }
    );
  }
}
