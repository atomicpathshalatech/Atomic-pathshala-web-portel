import { NextResponse } from "next/server";
import { requireCurrentUser, UnauthorizedError } from "@/lib/ai-chat/auth";
import { getPrisma } from "@/lib/ai-chat/prisma";
import { awardXp, registerDailyActivity, xpForQuizResult } from "@/lib/ai-chat/gamification";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/security/rate-limit";

export const runtime = "nodejs";

interface SubjectResult {
  subject: string;
  correct: number;
  wrong: number;
  unattempted: number;
  score: number;
  maxScore: number;
}

export async function POST(request: Request) {
  try {
    const user = await requireCurrentUser();
    const rl = await checkRateLimit(request, "AUTH", `quiz-result:${user.id}`);
    if (!rl.success) {
      return rateLimitExceededResponse(rl);
    }

    const body = (await request.json()) as { testName?: string; results?: SubjectResult[] };

    if (!body.testName || !Array.isArray(body.results) || body.results.length === 0 || body.results.length > 10) {
      return NextResponse.json({ error: "Invalid quiz result payload." }, { status: 400 });
    }

    const prisma = getPrisma();

    for (const result of body.results) {
      if (
        !result.subject ||
        typeof result.maxScore !== "number" ||
        result.maxScore <= 0 ||
        result.maxScore > 1000 ||
        typeof result.score !== "number" ||
        result.score < 0 ||
        result.score > result.maxScore ||
        result.correct < 0 ||
        result.wrong < 0 ||
        result.correct + result.wrong > 250
      ) {
        return NextResponse.json({ error: "Invalid score bounds in quiz result." }, { status: 400 });
      }

      const attempt = await prisma.testAttempt.create({
        data: {
          userId: user.id,
          testName: body.testName,
          subject: result.subject,
          score: result.score,
          maxScore: result.maxScore,
          answers: {
            correct: result.correct,
            wrong: result.wrong,
            unattempted: result.unattempted,
          },
          submittedAt: new Date(),
        },
      });

      const scorePercent = Math.max(0, Math.min(100, (result.score / result.maxScore) * 100));
      await awardXp(user.id, xpForQuizResult(scorePercent), {
        sourceId: attempt.id,
        activityName: "CORRECT_ANSWER",
        metadata: { testName: body.testName, subject: result.subject, scorePercent },
      });

      const student = await prisma.student.findUnique({ where: { userId: user.id }, select: { id: true } });
      if (student) {
        const { recordLearningActivity } = await import("@/lib/attendance/streak-engine");
        await recordLearningActivity({
          studentId: student.id,
          category: "QUESTION_PRACTICE",
          action: "SUBMITTED",
          title: body.testName,
          subject: result.subject,
          sourceEntityType: "TestAttempt",
          sourceEntityId: attempt.id,
          idempotencyKey: `QUIZ_RESULT:${attempt.id}`,
          questionsAttempted: result.correct + result.wrong,
          correctAnswers: result.correct,
          incorrectAnswers: result.wrong,
          skippedQuestions: result.unattempted,
          score: result.score,
          maxScore: result.maxScore,
          accuracyPercent: Math.round(scorePercent * 10) / 10,
          isCompleted: true,
        }).catch(() => {});
      }
    }

    await registerDailyActivity(user.id);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { error: "Sign in is required to save quiz results." },
        { status: 401 }
      );
    }
    console.error("[Quiz Result API]", error);
    return NextResponse.json({ error: "Could not save quiz result." }, { status: 500 });
  }
}
