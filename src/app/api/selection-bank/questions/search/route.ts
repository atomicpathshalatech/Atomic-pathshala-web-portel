import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { parseAndCleanQuestionIds } from "@/lib/selection-bank/selection-bank-service";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canRead = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
  if (!canRead) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const rawIds = req.nextUrl.searchParams.get("rawIds")?.trim() || "";
  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  const subject = req.nextUrl.searchParams.get("subject")?.trim() || "";
  const chapter = req.nextUrl.searchParams.get("chapter")?.trim() || "";
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 25)));

  if (rawIds) {
    const tokens = await parseAndCleanQuestionIds(rawIds);
    if (tokens.length === 0) {
      return NextResponse.json({ success: true, questions: [], missingTokens: [] });
    }
    const questions = await prisma.question.findMany({
      where: {
        OR: [{ id: { in: tokens } }, { questionCode: { in: tokens } }],
      },
      include: {
        translations: true,
        assets: { orderBy: { order: "asc" } },
      },
    });
    const foundSet = new Set<string>();
    for (const item of questions) {
      foundSet.add(item.id);
      if (item.questionCode) foundSet.add(item.questionCode);
    }
    const missingTokens = tokens.filter((t) => !foundSet.has(t));
    return NextResponse.json({ success: true, questions, missingTokens });
  }

  const where: any = {};
  if (subject) {
    where.subject = { equals: subject, mode: "insensitive" };
  }
  if (chapter) {
    where.chapter = { contains: chapter, mode: "insensitive" };
  }
  if (q) {
    where.OR = [
      { questionCode: { contains: q, mode: "insensitive" } },
      { topic: { contains: q, mode: "insensitive" } },
      { chapter: { contains: q, mode: "insensitive" } },
      {
        translations: {
          some: {
            statement: { contains: q, mode: "insensitive" },
          },
        },
      },
    ];
  }

  const questions = await prisma.question.findMany({
    where,
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      translations: true,
      assets: { orderBy: { order: "asc" } },
    },
  });

  return NextResponse.json({ success: true, questions });
}
