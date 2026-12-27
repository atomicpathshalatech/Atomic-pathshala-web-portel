import { prisma } from "@/lib/db";
import { generateQuestionId } from "@/lib/questions/id-generator";
import { createQuestion } from "@/lib/questions/question-management-service";
import { formatStructuredSolution, formatFullQuestionStatement, type QuizQuestion } from "@/lib/ai-chat/quiz";
import { deriveConcludedIndex } from "@/lib/questions/answer-consistency";
import { QuestionType, Difficulty } from "@prisma/client";
import { awardXp, registerDailyActivity } from "@/lib/ai-chat/gamification";

function mapQuestionTypeToPrisma(typeStr?: string): QuestionType {
  if (!typeStr) return QuestionType.SINGLE_CORRECT;
  const upper = typeStr.toUpperCase();
  if (upper.includes("MULTI") && upper.includes("CORRECT")) return QuestionType.MULTIPLE_CORRECT;
  if (upper.includes("INTEGER")) return QuestionType.INTEGER;
  if (upper.includes("NUMERICAL")) return QuestionType.NUMERICAL;
  if (upper.includes("STATEMENT")) return QuestionType.STATEMENT_BASED;
  if (upper.includes("MATCH")) return QuestionType.MATCH_COLUMN;
  if (upper.includes("ASSERTION")) return QuestionType.ASSERTION_REASON;
  return QuestionType.SINGLE_CORRECT;
}

function mapDifficultyToPrisma(diffStr?: string): Difficulty {
  if (!diffStr) return Difficulty.MEDIUM;
  const upper = diffStr.toUpperCase();
  if (upper === "EASY") return Difficulty.EASY;
  if (upper === "HARD" || upper === "ULTRA") return Difficulty.HARD;
  return Difficulty.MEDIUM;
}

export async function resolveUserId(userId?: string | null): Promise<string | null> {
  if (!userId || userId === "anonymous-student") {
    return null;
  }
  try {
    const existing = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    return existing?.id || null;
  } catch {
    return null;
  }
}

/**
 * 1. Create a Generation Job record for Atomic Guru analytics
 */
export async function createGenerationJob({
  userId,
  sourceModule,
  subject,
  chapter,
  topic,
  requestedQuestionCount,
}: {
  userId?: string | null;
  sourceModule: string;
  subject: string;
  chapter?: string;
  topic?: string;
  requestedQuestionCount: number;
}): Promise<string> {
  const safeUserId = await resolveUserId(userId);
  if (!safeUserId) return "";

  const job = await prisma.generationJob.create({
    data: {
      userId: safeUserId,
      sourceModule,
      subject,
      chapter: chapter || null,
      topic: topic || null,
      requestedQuestionCount,
      status: "PROCESSING",
    },
  });
  return job.id;
}

/**
 * 2. Update an existing Generation Job
 */
export async function updateGenerationJob({
  jobId,
  status,
  successfulCount = 0,
  failedCount = 0,
  errorDetails,
}: {
  jobId: string;
  status: "PROCESSING" | "COMPLETED" | "PARTIAL" | "FAILED";
  successfulCount?: number;
  failedCount?: number;
  errorDetails?: string;
}) {
  await prisma.generationJob.update({
    where: { id: jobId },
    data: {
      status,
      successfulQuestionCount: successfulCount,
      failedQuestionCount: failedCount,
      errorDetails: errorDetails || null,
      completedAt: status === "COMPLETED" || status === "FAILED" || status === "PARTIAL" ? new Date() : undefined,
    },
  }).catch((e) => console.warn("[GenerationJob] Update warning:", e));
}

/**
 * 3. Persist generated quiz & its questions into PracticeQuiz
 */
export async function persistPracticeQuiz({
  quizCode,
  userId,
  sourceModule,
  subject,
  chapter,
  topic,
  subTopic,
  questionCount,
  difficulty = "Medium",
  questionTypes,
  language = "english",
  generationJobId,
  questions,
}: {
  quizCode: string;
  userId?: string | null;
  sourceModule: string;
  subject: string;
  chapter?: string;
  topic?: string;
  subTopic?: string;
  questionCount: number;
  difficulty?: string;
  questionTypes?: string[];
  language?: string;
  generationJobId?: string;
  questions: QuizQuestion[];
}) {
  const safeUserId = await resolveUserId(userId);
  if (!safeUserId) return null;

  const practiceQuiz = await prisma.practiceQuiz.create({
    data: {
      quizCode,
      userId: safeUserId,
      sourceModule,
      subject,
      chapter: chapter || null,
      topic: topic || null,
      subTopic: subTopic || null,
      questionCount,
      difficulty,
      questionTypes: questionTypes || [],
      language,
      status: "ACTIVE",
      generationJobId: generationJobId || null,
      questions: {
        create: questions.map((q, index) => {
          const structured = formatStructuredSolution(q);
          const fullText = formatFullQuestionStatement(q);
          return {
            questionId: q.id,
            order: index + 1,
            subject: q.subject,
            text: fullText || q.text,
            options: q.options,
            correctIndex: q.correctIndex,
            explanation: q.explanation || structured.solution,
            explainQuestion: structured.explainQuestion,
            concept: structured.concept,
            solution: structured.solution,
            finalAnswer: structured.finalAnswer,
            chapter: q.chapter || chapter || null,
            topic: q.topic || topic || null,
            difficulty: q.difficulty || difficulty,
            questionType: q.questionType || "single_correct",
            snapshot: JSON.parse(JSON.stringify(q)),
          };
        }),
      },
    },
    include: {
      questions: true,
    },
  });

  return practiceQuiz;
}

/**
 * 4. Stream AI Generated Questions to Question Bank Draft
 * IMPORTANT: PYQ Practice questions MUST NEVER be streamed into Draft (Section 17 rule)
 */
export async function streamToQuestionBankDraft({
  questions,
  sourceModule,
  userId,
  language = "english",
  generationJobId,
}: {
  questions: QuizQuestion[];
  sourceModule: string;
  userId?: string | null;
  language?: string;
  generationJobId?: string;
}): Promise<number> {
  // STRICT RULE: PYQ questions are existing platform questions and must never enter Atomic Guru Draft
  if (sourceModule === "PYQ_PRACTICE" || sourceModule.toUpperCase().includes("PYQ")) {
    return 0;
  }

  const safeUserId = await resolveUserId(userId);
  if (!safeUserId) return 0;

  let savedCount = 0;

  for (const q of questions) {
    try {
      const structured = formatStructuredSolution(q);
      const code = await generateQuestionId(prisma, q.subject);
      const correctLetter = String.fromCharCode(65 + Math.max(0, Math.min(3, q.correctIndex ?? 0)));

      const optionsMap: Record<string, string> = {
        A: q.options[0] || "",
        B: q.options[1] || "",
        C: q.options[2] || "",
        D: q.options[3] || "",
      };

      const rich = q as QuizQuestion & {
        textEn?: string;
        textHi?: string;
        optionsEn?: string[];
        optionsHi?: string[];
        solutionEn?: string;
        solutionHi?: string;
        assertionHi?: string;
        reasonHi?: string;
        passageHi?: string;
        statementsBilingual?: Array<{ label?: string; en: string; hi: string }>;
        columnIBilingual?: Array<{ label?: string; en: string; hi: string }>;
        columnIIBilingual?: Array<{ label?: string; en: string; hi: string }>;
      };
      const isHindi = language === "hi" || language === "hindi";
      const enStatement = formatFullQuestionStatement({ ...q, text: rich.textEn || q.text }) || rich.textEn || q.text;
      const enOptionsArr = rich.optionsEn && rich.optionsEn.length === 4 ? rich.optionsEn : q.options;
      const enOptionsMap: Record<string, string> = {
        A: enOptionsArr[0] || "",
        B: enOptionsArr[1] || "",
        C: enOptionsArr[2] || "",
        D: enOptionsArr[3] || "",
      };

      const translations: Array<{
        language: "ENGLISH" | "HINDI";
        statement: string;
        options: Record<string, string>;
        correctOptionIds: string[];
        solution: string;
      }> = [
        {
          language: "ENGLISH",
          statement: enStatement,
          options: enOptionsMap,
          correctOptionIds: [correctLetter],
          solution: rich.solutionEn || structured.solution,
        },
      ];

      if (isHindi && rich.textHi?.trim() && Array.isArray(rich.optionsHi) && rich.optionsHi.length === 4) {
        const hiStatement =
          formatFullQuestionStatement({
            ...q,
            text: rich.textHi,
            passage: rich.passageHi || undefined,
            assertionText: rich.assertionHi || undefined,
            reasonText: rich.reasonHi || undefined,
            statements: rich.statementsBilingual?.map((s) => (s.label ? `${s.label}. ${s.hi}` : s.hi)),
            columnI: rich.columnIBilingual?.map((c, idx) => ({
              label: c.label || String.fromCharCode(65 + idx),
              text: c.hi || c.en,
            })),
            columnII: rich.columnIIBilingual?.map((c, idx) => ({
              label: c.label || ["P", "Q", "R", "S"][idx] || String(idx + 1),
              text: c.hi || c.en,
            })),
          }) || rich.textHi;
        translations.push({
          language: "HINDI",
          statement: hiStatement,
          options: {
            A: rich.optionsHi[0] || "",
            B: rich.optionsHi[1] || "",
            C: rich.optionsHi[2] || "",
            D: rich.optionsHi[3] || "",
          },
          correctOptionIds: [correctLetter],
          solution: rich.solutionHi || structured.solution,
        });
      }

      // Centralized create: fingerprint + concurrency-safe code + exact-dup
      // idempotency. `code` is honoured as the first attempt and reassigned on
      // conflict (previously a same-instant collision silently dropped the row).
      await createQuestion(
        {
          questionCode: code,
          subject: q.subject,
          chapter: q.chapter || q.topic || "General",
          topic: q.topic || q.chapter || "General",
          type: mapQuestionTypeToPrisma(q.questionType),
          difficulty: mapDifficultyToPrisma(q.difficulty),
          category: "ATOMIC_GURU",
          status: "DRAFT",
          solution: structured.solution,
          tags: `ATOMIC_GURU_GENERATED, SOURCE_${sourceModule}${generationJobId ? `, JOB_${generationJobId}` : ""}`,
          createdById: safeUserId,
        },
        translations,
        {
          versions: {
            create: {
              versionNumber: 1,
              editedById: safeUserId,
              changeType: "CREATE",
              snapshot: {
                statement: enStatement,
                options: enOptionsMap,
                correctOption: correctLetter,
                explainQuestion: structured.explainQuestion,
                concept: structured.concept,
                solution: structured.solution,
                finalAnswer: structured.finalAnswer,
                subject: q.subject,
                chapter: q.chapter,
                topic: q.topic,
                sourceModule,
              },
            },
          },
          auditUserId: safeUserId,
          sourceLabel: `ATOMIC_GURU:${sourceModule}`,
        }
      );

      savedCount++;
    } catch (err) {
      console.warn("[AtomicGuruPipeline] Failed to save question to draft:", err);
    }
  }

  return savedCount;
}

/**
 * 5. Idempotent per-question answer submission
 */
export async function recordQuizAnswer({
  attemptId,
  quizId,
  questionId,
  fallbackCorrectIndex,
  selectedIndex,
  timeTakenSec = 0,
  questionText,
  options,
  subject,
  chapter,
  topic,
  solution,
}: {
  attemptId: string;
  quizId?: string;
  questionId: string;
  selectedIndex: number;
  /** The quiz's own answer, used only when the question isn't stored. */
  fallbackCorrectIndex?: number;
  timeTakenSec?: number;
  questionText?: string;
  options?: any;
  subject?: string;
  chapter?: string;
  topic?: string;
  solution?: string;
}) {
  // Locate question in database for authoritative validation
  let correctIndex = 0;
  let questionRecord: any = null;

  if (quizId) {
    questionRecord = await prisma.practiceQuizQuestion.findFirst({
      where: { quizId, questionId },
    });
    if (questionRecord) {
      correctIndex = questionRecord.correctIndex;
    }
  }

  // If question was not found in PracticeQuizQuestion, lookup by id or fallback
  if (!questionRecord) {
    const pq = await prisma.practiceQuizQuestion.findFirst({
      where: { questionId },
    });
    if (pq) {
      questionRecord = pq;
      correctIndex = pq.correctIndex;
    }
  }

  if (!questionRecord && typeof fallbackCorrectIndex === "number") correctIndex = fallbackCorrectIndex;

  const finalQuestionText = questionRecord?.text || questionText || null;
  const finalOptions = questionRecord?.options || options || null;
  const finalSubject = questionRecord?.subject || subject || null;
  const finalChapter = questionRecord?.chapter || chapter || null;
  const finalTopic = questionRecord?.topic || topic || null;
  const structured = questionRecord ? formatStructuredSolution(questionRecord as any) : null;
  const finalSolution =
    structured?.solution ||
    questionRecord?.explanation ||
    (typeof solution === "string" ? solution : null);

  // Module 5 — answer/solution consistency enforced at evaluation time. The
  // solution the student actually sees is the source of truth: if it
  // confidently concludes a different option than the stored (or client-sent)
  // index, score against the solution. This closes the gap where a row saved
  // before the generation-time reconcile, or a client-supplied fallback index,
  // marks a student wrong for the very answer the displayed solution proves.
  //
  // ANSWER INTEGRITY (forensic audit): the STORED correct answer is the single
  // source of truth for scoring. A written solution that concludes a different
  // option is a data problem to FLAG for an administrator — it must NEVER
  // silently override the verified answer and change a student's score. (An
  // earlier version let the solution win here; that is the exact integrity bug
  // the audit removes: AI/solution flags, the administrator decides.) We only
  // detect and log the mismatch; `correctIndex` is used exactly as stored.
  const concludedIndex = deriveConcludedIndex(finalSolution, finalOptions, "explicit");
  if (concludedIndex !== null && concludedIndex !== correctIndex) {
    if (process.env.NODE_ENV !== "production" || Math.random() < 0.2) {
      console.warn(
        `[quiz_answer_solution_mismatch] stored correctIndex ${correctIndex} but solution concludes ${concludedIndex} (q=${questionId}) — flagged for review, NOT overriding`
      );
    }
  }

  const isCorrect = selectedIndex === correctIndex;
  const correctLetter = String.fromCharCode(65 + correctIndex);
  const selectedLetter = String.fromCharCode(65 + selectedIndex);

  // De-duplication: check how many times this student previously attempted this question
  let previousAttemptsCount = 0;
  try {
    const currentAttempt = await prisma.quizAttempt.findUnique({
      where: { id: attemptId },
      select: { userId: true },
    });
    if (currentAttempt?.userId) {
      const prevAnswer = await prisma.quizAttemptAnswer.findFirst({
        where: {
          questionId,
          attempt: { userId: currentAttempt.userId },
        },
        select: { attemptCount: true },
        orderBy: { lastAttemptedAt: "desc" },
      });
      if (prevAnswer?.attemptCount) {
        previousAttemptsCount = prevAnswer.attemptCount;
      }
    }
  } catch {}

  // Idempotent upsert on [attemptId, questionId]
  const answerRecord = await prisma.quizAttemptAnswer.upsert({
    where: {
      attemptId_questionId: {
        attemptId,
        questionId,
      },
    },
    update: {
      selectedIndex,
      selectedAnswer: selectedLetter,
      correctAnswer: correctLetter,
      isCorrect,
      timeTakenSec,
      questionText: finalQuestionText,
      options: finalOptions,
      subject: finalSubject,
      chapter: finalChapter,
      topic: finalTopic,
      solution: finalSolution,
      attemptCount: { increment: 1 },
      lastAttemptedAt: new Date(),
      answeredAt: new Date(),
    },
    create: {
      attemptId,
      quizId: quizId || null,
      questionId,
      selectedIndex,
      selectedAnswer: selectedLetter,
      correctAnswer: correctLetter,
      isCorrect,
      timeTakenSec,
      questionText: finalQuestionText,
      options: finalOptions,
      subject: finalSubject,
      chapter: finalChapter,
      topic: finalTopic,
      solution: finalSolution,
      attemptCount: previousAttemptsCount + 1,
      lastAttemptedAt: new Date(),
      answeredAt: new Date(),
    },
  });

  // Update StudentQuestionHistory & StudentTopicProgress when user is known
  try {
    const attempt = await prisma.quizAttempt.findUnique({
      where: { id: attemptId },
      select: { userId: true, subject: true, topic: true },
    });
    if (attempt?.userId) {
      const topicKey = `${attempt.subject.trim().toLowerCase().replace(/\s+/g, "_")}::${(attempt.topic || "general").trim().toLowerCase().replace(/\s+/g, "_")}`;
      await prisma.studentQuestionHistory.upsert({
        where: { userId_questionBankId: { userId: attempt.userId, questionBankId: questionId } },
        update: {
          attemptCount: { increment: 1 },
          lastAttemptedAt: new Date(),
          selectedIndex,
          isCorrect,
          timeTakenSec,
          quizAttemptId: attemptId,
        },
        create: {
          userId: attempt.userId,
          questionBankId: questionId,
          topicKey,
          quizAttemptId: attemptId,
          selectedIndex,
          isCorrect,
          timeTakenSec,
        },
      });
      await prisma.studentTopicProgress.upsert({
        where: { userId_topicKey: { userId: attempt.userId, topicKey } },
        update: {
          totalAnswered: { increment: 1 },
          ...(isCorrect ? { totalCorrect: { increment: 1 } } : {}),
        },
        create: {
          userId: attempt.userId,
          topicKey,
          subject: attempt.subject,
          topic: attempt.topic || "General",
          totalAnswered: 1,
          totalCorrect: isCorrect ? 1 : 0,
        },
      });
    }
  } catch {}

  return {
    answerRecord,
    isCorrect,
    correctIndex,
    solution: structured,
  };
}

/**
 * 6. Finalize quiz attempt with authoritative server-side score calculation
 */
export async function finalizeQuizAttempt({
  attemptId,
  userId,
  timeTakenSec,
}: {
  attemptId: string;
  userId: string;
  timeTakenSec?: number;
}) {
  const attempt = await prisma.quizAttempt.findUnique({
    where: { id: attemptId },
    include: {
      answers: true,
      quiz: {
        include: { questions: true },
      },
    },
  });

  if (!attempt) {
    throw new Error("Quiz attempt not found.");
  }

  // Calculate scores server-side
  const totalQuestions = attempt.quiz?.questions.length || attempt.totalQuestions;
  const answersMap = new Map(attempt.answers.map((a) => [a.questionId, a]));

  let correctCount = 0;
  let wrongCount = 0;

  if (attempt.quiz?.questions && attempt.quiz.questions.length > 0) {
    for (const q of attempt.quiz.questions) {
      const ans = answersMap.get(q.questionId);
      if (ans && ans.selectedIndex !== null) {
        if (ans.selectedIndex === q.correctIndex) {
          correctCount++;
        } else {
          wrongCount++;
        }
      }
    }
  } else {
    correctCount = attempt.answers.filter((a) => a.isCorrect).length;
    wrongCount = attempt.answers.filter((a) => a.selectedIndex !== null && !a.isCorrect).length;
  }

  const unattemptedCount = Math.max(0, totalQuestions - (correctCount + wrongCount));
  // NEET Marking: +4 for correct, -1 for incorrect
  const finalScore = correctCount * 4 - wrongCount * 1;
  const attempted = correctCount + wrongCount;
  const accuracy = attempted > 0 ? Math.round((correctCount / attempted) * 100) : 0;

  // Update QuizAttempt
  const updatedAttempt = await prisma.quizAttempt.update({
    where: { id: attemptId },
    data: {
      correct: correctCount,
      wrong: wrongCount,
      unattempted: unattemptedCount,
      score: finalScore,
      accuracy,
      timeTakenSec: timeTakenSec ?? attempt.timeTakenSec,
    },
  });

  // Mark PracticeQuiz as completed
  if (attempt.quizId) {
    await prisma.practiceQuiz.update({
      where: { id: attempt.quizId },
      data: { status: "COMPLETED" },
    }).catch(() => {});
  }

  // Register daily activity and award XP
  await registerDailyActivity(userId).catch(() => {});
  const xpGained = correctCount * 10 + wrongCount * 2;
  await awardXp(userId, xpGained, {
    sourceId: attempt.id || (updatedAttempt as any)?.id,
    activityName: "CORRECT_ANSWER",
    metadata: { quizId: attempt.quizId, correctCount, wrongCount },
  }).catch(() => {});

  return {
    attempt: updatedAttempt,
    totalQuestions,
    correct: correctCount,
    wrong: wrongCount,
    unattempted: unattemptedCount,
    score: finalScore,
    accuracy,
    xpGained,
  };
}

/**
 * 7. Persist generated quiz PDF
 */
export async function persistQuizPdf({
  quizId,
  userId,
  fileName,
  fileSizeBytes = 0,
  publicUrl,
  storageKey,
  generationJobId,
}: {
  quizId: string;
  userId?: string | null;
  fileName: string;
  fileSizeBytes?: number;
  publicUrl?: string;
  storageKey?: string;
  generationJobId?: string;
}) {
  const safeUserId = await resolveUserId(userId);
  if (!safeUserId) return null;

  return prisma.practiceQuizPdf.create({
    data: {
      quizId,
      userId: safeUserId,
      generationJobId: generationJobId || null,
      fileName,
      storageKey: storageKey || null,
      publicUrl: publicUrl || null,
      fileSizeBytes,
    },
  });
}
