import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser, UnauthorizedError } from "@/lib/ai-chat/auth";
import { getPrisma } from "@/lib/ai-chat/prisma";
import { recordQuizAnswer } from "@/lib/ai-chat/atomicGuruPipeline";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    const body = (await request.json()) as {
      attemptId?: string;
      quizId?: string;
      questionId?: string;
      selectedIndex?: number;
      correctIndex?: number;
      timeTakenSec?: number;
      questionText?: string;
      options?: any;
      subject?: string;
      chapter?: string;
      topic?: string;
      solution?: string;
    };

    const {
      attemptId,
      quizId,
      questionId,
      selectedIndex,
      correctIndex,
      timeTakenSec = 0,
      questionText,
      options,
      subject,
      chapter,
      topic,
      solution,
    } = body;

    if (!questionId || selectedIndex === undefined) {
      return NextResponse.json({ error: "Missing required answer fields." }, { status: 400 });
    }

    if (attemptId) {
      const prisma = getPrisma();
      const attempt = await prisma.quizAttempt.findUnique({
        where: { id: attemptId },
        select: { userId: true },
      });
      if (!attempt || attempt.userId !== user.id) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
    }

    const effectiveAttemptId = attemptId || `attempt-${user.id}-${quizId || Date.now()}`;

    const result = await recordQuizAnswer({
      attemptId: effectiveAttemptId,
      quizId,
      questionId,
      selectedIndex,
      fallbackCorrectIndex: typeof correctIndex === "number" ? correctIndex : undefined,
      timeTakenSec,
      questionText,
      options,
      subject,
      chapter,
      topic,
      solution,
    });

    return NextResponse.json({
      success: true,
      isCorrect: result.isCorrect,
      correctIndex: result.correctIndex,
      solution: result.solution,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    }
    console.error("[Quiz Answer API]", error);
    return NextResponse.json({ error: "Could not evaluate or record answer." }, { status: 500 });
  }
}
