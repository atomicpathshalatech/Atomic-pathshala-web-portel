import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedStudent } from "@/lib/ncert/auth-helper";
import {
  getOrGeneratePageQuestionPool,
  sanitizeQuestionsForClient,
} from "@/lib/ncert/question-pool";
import { NCERTPageProgressStatus } from "@prisma/client";

// Generating a page set asks the AI and can take a while.
export const maxDuration = 60;

export async function POST(
  request: NextRequest,
  { params }: { params: { documentId: string; pageNumber: string } }
) {
  try {
    const auth = await getAuthenticatedStudent();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { documentId, pageNumber: rawPageNumber } = params;
    const pageNumber = parseInt(rawPageNumber, 10);

    const page = await prisma.ncertPage.findUnique({
      where: {
        documentId_pageNumber: {
          documentId,
          pageNumber,
        },
      },
      include: { document: true },
    });

    if (!page) {
      return NextResponse.json({ error: "Page not found" }, { status: 404 });
    }

    if (!page.extractedText || page.extractedText.trim().length < 40) {
      return NextResponse.json({
        message: "This page has no practiceable text (e.g. cover or blank page). Please continue to the next page.",
        questions: [],
        canSkip: true,
        reason: "EMPTY_PAGE_CONTENT",
      });
    }

    // Initialize or get student progress
    const pageProgress = await prisma.ncertStudentPageProgress.upsert({
      where: {
        studentId_pageId: {
          studentId: auth.student.id,
          pageId: page.id,
        },
      },
      update: {
        status: NCERTPageProgressStatus.IN_PROGRESS,
      },
      create: {
        studentId: auth.student.id,
        documentId,
        chapterId: page.document.academicChapterId,
        pageId: page.id,
        pageNumber: page.pageNumber,
        language: page.document.language,
        status: NCERTPageProgressStatus.IN_PROGRESS,
        attemptCount: 1,
      },
    });

    const poolSet = pageProgress.attemptCount || 1;
    // Prepare or fetch questions
    const questions = await getOrGeneratePageQuestionPool(
      page.id,
      poolSet,
      auth.userId || auth.student.userId
    );

    if (questions.length === 0) {
      // Keep this neutral: a student must never see anything about AI quota or
      // balance (the real reason is logged server-side in the key manager).
      return NextResponse.json({
        message: "Something went wrong. Please try again after some time.",
        questions: [],
        canSkip: true,
      });
    }

    return NextResponse.json({
      questions: sanitizeQuestionsForClient(questions),
      attemptNumber: poolSet,
    });
  } catch (error: any) {
    console.error("[NCERT Start Practice API] Error:", error);
    return NextResponse.json({ error: error.message || "Failed to start practice" }, { status: 500 });
  }
}
