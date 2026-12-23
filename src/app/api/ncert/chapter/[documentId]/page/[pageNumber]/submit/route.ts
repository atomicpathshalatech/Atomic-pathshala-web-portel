import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedStudent } from "@/lib/ncert/auth-helper";
import { evaluateStudentSubmission } from "@/lib/ncert/question-pool";
import { recordLearningActivity, toISTDateKey } from "@/lib/attendance/streak-engine";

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

    const body = await request.json();
    const { answers } = body;

    if (!Array.isArray(answers) || answers.length === 0) {
      return NextResponse.json({ error: "Answers array is required" }, { status: 400 });
    }

    const page = await prisma.ncertPage.findUnique({
      where: {
        documentId_pageNumber: {
          documentId,
          pageNumber,
        },
      },
    });

    if (!page) {
      return NextResponse.json({ error: "Page not found" }, { status: 404 });
    }

    const result = await evaluateStudentSubmission({
      studentId: auth.student.id,
      documentId,
      pageId: page.id,
      answers,
    });

    const correctCount = Number((result as any)?.correctCount ?? 0);
    const incorrectCount = Number((result as any)?.incorrectCount ?? 0);

    if (correctCount > 0) {
      const { awardActivityXp } = await import("@/lib/gamification/xp-engine");
      await awardActivityXp({
        studentId: auth.student.id,
        activityName: "CORRECT_ANSWER",
        sourceEntityId: page.id,
        idempotencyKey: `NCERT_CORRECT:${documentId}:${pageNumber}:${auth.student.id}:${Date.now()}`,
        customXp: correctCount * 10,
        payload: { documentId, pageNumber, correctCount, incorrectCount },
      }).catch((err) => console.error("[ncert_xp_error]", err));
    }

    await recordLearningActivity({
      studentId: auth.student.id,
      category: "QUESTION_PRACTICE",
      action: "SUBMITTED",
      title: `NCERT Practice — Page ${pageNumber}`,
      sourceEntityType: "NcertPage",
      sourceEntityId: page.id,
      idempotencyKey: `NCERT:${documentId}:${pageNumber}:${auth.student.id}:${toISTDateKey()}`,
      questionsAttempted: answers.length,
      correctAnswers: correctCount,
      incorrectAnswers: incorrectCount,
      accuracyPercent: typeof (result as any)?.accuracy === "number" ? (result as any).accuracy : null,
      isCompleted: true,
      metadata: { documentId, pageNumber },
    }).catch((err) => console.error("[ncert_activity_error]", err));

    return NextResponse.json({ result });
  } catch (error: any) {
    console.error("[NCERT Submit API] Error:", error);
    return NextResponse.json({ error: error.message || "Failed to submit answers" }, { status: 500 });
  }
}
