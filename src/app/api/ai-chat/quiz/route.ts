import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { getCurrentUser } from "@/lib/ai-chat/auth";
import {
  hasActiveSubscription,
  getDailyQuestionsUsed,
  recordQuestionUsage,
  checkGuestUsage,
  recordGuestUsage,
  DAILY_FREE_LIMIT,
  GUEST_DAILY_LIMIT,
} from "@/lib/ai-chat/access";
import {
  persistPracticeQuiz,
  streamToQuestionBankDraft,
} from "@/lib/ai-chat/atomicGuruPipeline";
import { executeGlobalGeneration } from "@/lib/ai-chat/practice-engine/global-engine";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 90;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      subject?: string;
      className?: string;
      chapterId?: string;
      topicId?: string;
      subtopicId?: string;
      language?: string;
      topic?: string;
      questionCount?: number;
      level?: string;
      format?: string;
      questionTypes?: string[];
      sourceModule?: string;
      idempotencyKey?: string;
      requestId?: string;
      promptVersion?: string;
    };

    const user = await getCurrentUser();

    // F-12: meter unauthenticated (guest) LLM generation. Previously a request
    // with no studentId skipped the subscription/limit check entirely, so guests
    // had unlimited generation. We now enforce the existing guest daily cap,
    // keyed by a privacy-preserving hash of IP + user-agent (the guestUsage
    // table also stores the IP, matching its original design). This cannot be
    // bypassed by changing the client-supplied requestId.
    let guestId: string | null = null;
    let guestIp = "";
    if (!user?.id) {
      const fwd = request.headers.get("x-forwarded-for") || "";
      guestIp =
        (fwd.split(",")[0] || "").trim() ||
        (request.headers.get("x-real-ip") || "").trim() ||
        "unknown";
      const ua = request.headers.get("user-agent") || "";
      guestId = "guest:" + crypto.createHash("sha256").update(`${guestIp}|${ua}`).digest("hex").slice(0, 24);
      const gate = await checkGuestUsage(guestId, guestIp);
      if (!gate.allowed) {
        return NextResponse.json(
          {
            error: `Aaj ke free guest sawaal (${GUEST_DAILY_LIMIT}) khatam ho gaye. Login karke unlimited practice karein.`,
            code: "GUEST_LIMIT_REACHED",
          },
          { status: 429 }
        );
      }
    }

    const result = await executeGlobalGeneration(
      {
        studentId: user?.id,
        requireAuth: false, // preserves guest/public practice compatibility when session is absent, while never attributing to another user
        subject: body.subject,
        className: body.className,
        chapterId: body.chapterId,
        topicId: body.topicId,
        subtopicId: body.subtopicId,
        topic: body.topic,
        language: body.language,
        questionCount: body.questionCount,
        level: body.level,
        format: body.format,
        questionTypes: body.questionTypes,
        sourceModule: body.sourceModule,
        idempotencyKey: body.idempotencyKey,
        requestId: body.requestId,
        promptVersion: body.promptVersion,
      },
      {
        checkSubscriptionAndLimit: async (studentId, isNcert) => {
          if (isNcert) return { allowed: true };
          const isSubscribed = await hasActiveSubscription(studentId);
          if (isSubscribed) return { allowed: true };
          const used = await getDailyQuestionsUsed(studentId, "QUIZ_GENERATED");
          if (used >= DAILY_FREE_LIMIT) {
            return {
              allowed: false,
              error: "Aaj ke free sawaal khatam ho gaye. Subscribe karke unlimited access paayein.",
            };
          }
          return { allowed: true };
        },
        recordUsage: async (studentId, isNcert) => {
          if (!isNcert) {
            await recordQuestionUsage(studentId, "QUIZ_GENERATED");
          }
        },
        createJob: async (input) => {
          const job = await prisma.generationJob.create({
            data: input as never,
            select: { id: true },
          });
          return job.id;
        },
        updateJob: async (jobId, patch) => {
          const status = patch.status as string | undefined;
          const completedAt =
            status === "COMPLETED" || status === "FAILED" || status === "PARTIAL"
              ? new Date()
              : undefined;
          await prisma.generationJob.update({
            where: { id: jobId },
            data: { ...patch, ...(completedAt ? { completedAt } : {}) } as never,
          });
        },
        persistQuiz: async (input) => {
          return persistPracticeQuiz({
            ...input,
            userId: input.userId,
          });
        },
        logQualityMetric: async (data) => {
          waitUntil(
            prisma.questionQualityMetric
              .create({ data: data as never })
              .catch(() => undefined)
          );
        },
        streamDraftAndBank: ({ questions, sourceModule, userId, language, generationJobId }) => {
          // Note: persistValidatedQuestionsToBank already saved canonical EN+HI rows to QuestionBank.
          // Here we only stream new AI questions to the Team Question Bank Draft queue.
          waitUntil(
            (async () => {
              try {
                await streamToQuestionBankDraft({
                  questions,
                  sourceModule,
                  userId,
                  language,
                  generationJobId,
                });
              } catch (draftErr) {
                console.warn("[AtomicGuru] Question Bank Draft streaming warning:", draftErr);
              }
            })()
          );
        },
      }
    );

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          code: result.errorCode,
          requestId: result.requestId,
          jobId: result.jobId,
          jobStatus: result.jobStatus,
          stage: result.stage,
          poolExhausted: result.poolExhausted,
          revisionAvailable: result.revisionAvailable,
          retryAvailable: result.retryAvailable,
          englishAvailable: result.englishAvailable,
        },
        { status: result.status }
      );
    }

    // F-12: count this successful guest generation (skip cache hits).
    if (guestId && !result.fromCache) {
      await recordGuestUsage(guestId, guestIp).catch(() => undefined);
    }

    return NextResponse.json({
      language: result.language,
      questions: result.questions,
      entries: result.entries,
      quizId: result.quizId,
      generationJobId: result.jobId,
      jobStatus: result.jobStatus,
      stage: result.stage,
      requestId: result.requestId,
      promptVersion: result.promptVersion,
      provider: result.provider,
      model: result.model,
      difficultyTier: result.difficultyTier,
      poolExhausted: result.poolExhausted,
      revisionAvailable: result.revisionAvailable,
      fromCache: result.fromCache ?? false,
    });
  } catch (error) {
    console.error("[Quiz API]", error);
    return NextResponse.json(
      {
        error: "Question generation is temporarily unavailable. Please try again.",
        code: "INTERNAL_ERROR",
        retryAvailable: true,
      },
      { status: 500 }
    );
  }
}
