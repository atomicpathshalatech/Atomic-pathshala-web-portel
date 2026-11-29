import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { importTopicsToChapter } from "@/lib/selection-bank/selection-bank-service";

export async function POST(
  req: NextRequest,
  { params }: { params: { chapterId: string } }
) {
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

    if (body.action === "create_subtopic" && body.topicId) {
      const title = String(body.title || "").trim();
      if (!title) return NextResponse.json({ error: "Subtopic title is required" }, { status: 400 });
      const maxOrder = await prisma.selectionBankSubtopic.aggregate({
        where: { topicId: String(body.topicId) },
        _max: { order: true },
      });
      const subtopic = await prisma.selectionBankSubtopic.create({
        data: {
          topicId: String(body.topicId),
          title,
          titleHindi: body.titleHindi ? String(body.titleHindi).trim() : null,
          subtopicNumber: body.subtopicNumber ? String(body.subtopicNumber).trim() : null,
          order: (maxOrder._max.order ?? 0) + 1,
          createdById: session.user.id,
        },
      });
      return NextResponse.json({ success: true, subtopic }, { status: 201 });
    }

    if (body.academicChapterId) {
      const academicTopics = await prisma.academicTopic.findMany({
        where: { chapterId: String(body.academicChapterId), isActive: true },
        orderBy: [{ displayOrder: "asc" }, { topicNumber: "asc" }],
      });
      const created = await importTopicsToChapter(
        params.chapterId,
        academicTopics.map((t) => ({
          title: t.title,
          titleHindi: t.titleHindi || undefined,
          topicNumber: t.topicNumber,
        })),
        session.user.id
      );
      return NextResponse.json({ success: true, topics: created }, { status: 201 });
    }

    if (Array.isArray(body.topics)) {
      const created = await importTopicsToChapter(
        params.chapterId,
        body.topics,
        session.user.id
      );
      return NextResponse.json({ success: true, topics: created }, { status: 201 });
    }

    const title = String(body.title || "").trim();
    if (!title) {
      return NextResponse.json({ error: "Topic title is required" }, { status: 400 });
    }

    const existing = await prisma.selectionBankTopic.findUnique({
      where: { chapterId_title: { chapterId: params.chapterId, title } },
    });
    if (existing) {
      return NextResponse.json({ error: `Topic "${title}" already exists` }, { status: 400 });
    }

    const maxOrder = await prisma.selectionBankTopic.aggregate({
      where: { chapterId: params.chapterId },
      _max: { order: true },
    });

    const topic = await prisma.selectionBankTopic.create({
      data: {
        chapterId: params.chapterId,
        title,
        titleHindi: body.titleHindi ? String(body.titleHindi).trim() : null,
        topicNumber: body.topicNumber ? String(body.topicNumber).trim() : null,
        order: (maxOrder._max.order ?? 0) + 1,
        createdById: session.user.id,
      },
    });
    return NextResponse.json({ success: true, topic }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create topic" },
      { status: 400 }
    );
  }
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

    if (Array.isArray(body.orderedTopicIds)) {
      await prisma.$transaction(
        body.orderedTopicIds.map((id: string, idx: number) =>
          prisma.selectionBankTopic.update({
            where: { id },
            data: { order: idx + 1 },
          })
        )
      );
      return NextResponse.json({ success: true });
    }

    if (!body.topicId) {
      return NextResponse.json({ error: "topicId is required" }, { status: 400 });
    }

    const updated = await prisma.selectionBankTopic.update({
      where: { id: String(body.topicId), chapterId: params.chapterId },
      data: {
        ...(body.title !== undefined ? { title: String(body.title).trim() } : {}),
        ...(body.titleHindi !== undefined ? { titleHindi: body.titleHindi ? String(body.titleHindi).trim() : null } : {}),
        ...(body.topicNumber !== undefined ? { topicNumber: body.topicNumber ? String(body.topicNumber).trim() : null } : {}),
      },
    });
    return NextResponse.json({ success: true, topic: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update topic" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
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

  const subtopicId = req.nextUrl.searchParams.get("subtopicId");
  if (subtopicId) {
    await prisma.selectionBankSubtopic.delete({ where: { id: subtopicId } });
    return NextResponse.json({ success: true });
  }

  const topicId = req.nextUrl.searchParams.get("topicId");
  if (!topicId) {
    return NextResponse.json({ error: "topicId or subtopicId is required" }, { status: 400 });
  }

  await prisma.selectionBankTopic.delete({
    where: { id: topicId, chapterId: params.chapterId },
  });
  return NextResponse.json({ success: true });
}
