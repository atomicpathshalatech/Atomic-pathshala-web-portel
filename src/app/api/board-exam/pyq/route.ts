import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const paperId = searchParams.get("paperId");
    const boardCode = searchParams.get("board");
    const classCode = searchParams.get("class");
    const subjectCode = searchParams.get("subject");
    const yearParam = searchParams.get("year");
    const mediumParam = searchParams.get("medium");

    if (paperId) {
      const pyq = await prisma.previousYearPaper.findFirst({
        where: { id: paperId, isPublished: true },
        include: {
          board: { select: { code: true, name: true, shortName: true } },
          boardClass: { select: { code: true, name: true } },
          boardSubject: { select: { code: true, name: true, stream: true, fullMarks: true } },
          sourcePaper: {
            include: {
              sourceDocument: {
                select: {
                  filename: true,
                  totalPrintedPages: true,
                  pagesProvided: true,
                  missingPages: true,
                },
              },
              questions: {
                orderBy: [{ sectionCode: "asc" }, { questionNumber: "asc" }],
                include: {
                  options: { orderBy: { orderIndex: "asc" } },
                },
              },
            },
          },
        },
      });

      if (!pyq) {
        return NextResponse.json({ error: "Previous year paper not found or not published." }, { status: 404 });
      }

      return NextResponse.json({ paper: pyq });
    }

    const where: any = { isPublished: true };
    if (boardCode) where.board = { code: boardCode };
    if (classCode) where.boardClass = { code: classCode };
    if (subjectCode) where.boardSubject = { code: subjectCode };
    if (yearParam && !Number.isNaN(Number(yearParam))) where.year = Number(yearParam);
    if (mediumParam && ["ENGLISH", "HINDI", "BILINGUAL"].includes(mediumParam.toUpperCase())) {
      where.medium = mediumParam.toUpperCase();
    }

    const [papers, allPublished] = await Promise.all([
      prisma.previousYearPaper.findMany({
        where,
        orderBy: [{ year: "desc" }, { boardSubject: { name: "asc" } }],
        include: {
          board: { select: { code: true, name: true, shortName: true } },
          boardClass: { select: { code: true, name: true } },
          boardSubject: { select: { code: true, name: true, stream: true, fullMarks: true } },
          sourcePaper: {
            select: {
              id: true,
              title: true,
              examination: true,
              setCode: true,
              bookletCode: true,
              subjectCode: true,
              medium: true,
              fullMarks: true,
              timeAllowed: true,
              declaredTotalQuestions: true,
              extractedTotalQuestions: true,
              isReconciled: true,
              answerKeyAvailable: true,
              notes: true,
            },
          },
        },
      }),
      prisma.previousYearPaper.findMany({
        where: { isPublished: true },
        select: {
          year: true,
          medium: true,
          board: { select: { code: true, name: true, shortName: true } },
          boardClass: { select: { code: true, name: true } },
          boardSubject: { select: { code: true, name: true } },
        },
      }),
    ]);

    const boards = Array.from(new Map(allPublished.map((p) => [p.board.code, p.board])).values());
    const classes = Array.from(new Map(allPublished.map((p) => [p.boardClass.code, p.boardClass])).values());
    const subjects = Array.from(new Map(allPublished.map((p) => [p.boardSubject.code, p.boardSubject])).values()).sort(
      (a, b) => a.name.localeCompare(b.name)
    );
    const years = Array.from(new Set(allPublished.map((p) => p.year))).sort((a, b) => b - a);
    const mediums = Array.from(new Set(allPublished.map((p) => p.medium)));

    return NextResponse.json({
      papers,
      filters: { boards, classes, subjects, years, mediums },
    });
  } catch (error) {
    console.error("[GET /api/board-exam/pyq] error:", error);
    return NextResponse.json({ error: "Failed to load previous year papers" }, { status: 500 });
  }
}
