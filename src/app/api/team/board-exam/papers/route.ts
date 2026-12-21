import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requireTeamSession } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { prisma } from "@/lib/db";
import { BoardExamVerificationStatus, BoardExamWorkflowStatus } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorizeTeam() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const { permissions } = await requireTeamSession();
  if (!permissions.has(PERMISSIONS.CHAPTER_READ)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session, permissions };
}

export async function GET(req: NextRequest) {
  const auth = await authorizeTeam();
  if ("error" in auth) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const sourcePaperId = searchParams.get("sourcePaperId");
    const yearParam = searchParams.get("year");
    const subjectCode = searchParams.get("subject");
    const statusParam = searchParams.get("verificationStatus");

    if (sourcePaperId) {
      const paper = await prisma.sourcePaper.findUnique({
        where: { id: sourcePaperId },
        include: {
          board: { select: { code: true, name: true, shortName: true } },
          boardClass: { select: { code: true, name: true } },
          boardSubject: { select: { code: true, name: true } },
          sourceDocument: true,
          previousYearPaper: true,
          questions: {
            where:
              statusParam && statusParam !== "ALL"
                ? { verificationStatus: statusParam as BoardExamVerificationStatus }
                : undefined,
            orderBy: [{ sectionCode: "asc" }, { questionNumber: "asc" }],
            include: {
              options: { orderBy: { orderIndex: "asc" } },
              answers: true,
            },
          },
        },
      });
      if (!paper) {
        return NextResponse.json({ error: "Source paper not found" }, { status: 404 });
      }
      return NextResponse.json({ paper });
    }

    const where: any = {};
    if (yearParam && !Number.isNaN(Number(yearParam))) where.year = Number(yearParam);
    if (subjectCode && subjectCode !== "ALL") where.boardSubject = { code: subjectCode };

    const papers = await prisma.sourcePaper.findMany({
      where,
      orderBy: [{ year: "desc" }, { boardSubject: { name: "asc" } }],
      include: {
        board: { select: { code: true, name: true, shortName: true } },
        boardClass: { select: { code: true, name: true } },
        boardSubject: { select: { code: true, name: true } },
        sourceDocument: {
          select: {
            filename: true,
            totalPrintedPages: true,
            pagesProvided: true,
            missingPages: true,
          },
        },
        previousYearPaper: { select: { id: true, isPublished: true, downloadCount: true } },
        _count: { select: { questions: true } },
      },
    });

    const verifiedCounts = await prisma.boardExamQuestion.groupBy({
      by: ["sourcePaperId", "verificationStatus"],
      _count: { _all: true },
    });

    const countsMap = new Map<string, Record<string, number>>();
    for (const row of verifiedCounts) {
      const curr = countsMap.get(row.sourcePaperId) || {};
      curr[row.verificationStatus] = row._count._all;
      countsMap.set(row.sourcePaperId, curr);
    }

    return NextResponse.json({
      papers: papers.map((p) => ({
        ...p,
        verificationBreakdown: countsMap.get(p.id) || {},
      })),
    });
  } catch (error) {
    console.error("[GET /api/team/board-exam/papers] error:", error);
    return NextResponse.json({ error: "Failed to load board exam papers" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await authorizeTeam();
  if ("error" in auth) return auth.error;

  try {
    const body = await req.json();
    const { action } = body;

    if (action === "toggle_publish_paper") {
      const { sourcePaperId, isPublished } = body;
      const sp = await prisma.sourcePaper.findUnique({ where: { id: sourcePaperId } });
      if (!sp) return NextResponse.json({ error: "Source paper not found" }, { status: 404 });

      if (isPublished && !sp.isReconciled) {
        return NextResponse.json(
          {
            error: `Cannot publish incomplete paper (${sp.extractedTotalQuestions}/${sp.declaredTotalQuestions} questions extracted). Upload missing pages first.`,
          },
          { status: 400 }
        );
      }

      const updated = await prisma.sourcePaper.update({
        where: { id: sourcePaperId },
        data: {
          isPublished: Boolean(isPublished),
          publishedAt: isPublished ? new Date() : null,
          workflowStatus: isPublished ? BoardExamWorkflowStatus.PUBLISHED : sp.workflowStatus,
        },
      });

      await prisma.previousYearPaper.updateMany({
        where: { sourcePaperId },
        data: { isPublished: Boolean(isPublished) },
      });

      await prisma.boardExamAuditLog.create({
        data: {
          sourcePaperId,
          actorUserId: auth.session.user.id,
          actorEmail: auth.session.user.email || null,
          action: isPublished ? "PAPER_PUBLISHED" : "PAPER_UNPUBLISHED",
        },
      });

      return NextResponse.json({ paper: updated });
    }

    if (action === "update_question") {
      const { questionId, textEn, textHi, marks, questionType, verificationStatus, options } = body;
      const updatedQ = await prisma.boardExamQuestion.update({
        where: { id: questionId },
        data: {
          ...(textEn !== undefined ? { textEn } : {}),
          ...(textHi !== undefined ? { textHi } : {}),
          ...(marks !== undefined ? { marks: Number(marks) } : {}),
          ...(questionType !== undefined ? { questionType } : {}),
          ...(verificationStatus ? { verificationStatus } : {}),
        },
      });

      if (Array.isArray(options)) {
        for (const opt of options) {
          if (opt.id) {
            await prisma.boardExamQuestionOption.update({
              where: { id: opt.id },
              data: {
                ...(opt.textEn !== undefined ? { textEn: opt.textEn } : {}),
                ...(opt.textHi !== undefined ? { textHi: opt.textHi } : {}),
                ...(opt.isCorrect !== undefined ? { isCorrect: Boolean(opt.isCorrect) } : {}),
              },
            });
          }
        }
      }

      if (verificationStatus) {
        await prisma.boardExamQuestionVerification.create({
          data: {
            questionId,
            status: verificationStatus,
            reviewerUserId: auth.session.user.id,
            reviewerEmail: auth.session.user.email || null,
          },
        });
      }

      return NextResponse.json({ question: updatedQ });
    }

    if (action === "bulk_verify_paper") {
      const { sourcePaperId, status } = body;
      const targetStatus = (status || "VERIFIED") as BoardExamVerificationStatus;
      const res = await prisma.boardExamQuestion.updateMany({
        where: { sourcePaperId },
        data: { verificationStatus: targetStatus },
      });

      if (targetStatus === BoardExamVerificationStatus.VERIFIED) {
        await prisma.sourcePaper.update({
          where: { id: sourcePaperId },
          data: { workflowStatus: BoardExamWorkflowStatus.EXTRACTION_VERIFIED },
        });
      }

      await prisma.boardExamAuditLog.create({
        data: {
          sourcePaperId,
          actorUserId: auth.session.user.id,
          actorEmail: auth.session.user.email || null,
          action: `BULK_STATUS_${targetStatus}`,
          detailsJson: { updatedCount: res.count },
        },
      });

      return NextResponse.json({ updatedCount: res.count });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    console.error("[PATCH /api/team/board-exam/papers] error:", error);
    return NextResponse.json({ error: "Failed to update paper" }, { status: 500 });
  }
}
