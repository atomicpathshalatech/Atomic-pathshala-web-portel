import crypto from "crypto";
import { prisma } from "@/lib/db";
import { formatFullQuestionStatement, type QuestionType } from "@/lib/ai-chat/quiz";
import { computeSemanticFingerprint, getSeenQuestionIds } from "./deduplicator";
import type { DifficultyTier, ProgressionState, RichBilingualQuestion } from "./types";

export function normalizeTopicKey(subject: string, topic?: string): string {
  const s = subject.trim().toLowerCase().replace(/\s+/g, "_");
  const t = (topic || "general").trim().toLowerCase().replace(/\s+/g, "_");
  return `${s}::${t}`;
}

export function computeNextTier(opts: {
  attemptsCount: number;
  currentTier: number;
  totalAnswered: number;
  totalCorrect: number;
}): DifficultyTier {
  if (opts.attemptsCount <= 0) return 1;
  if (opts.attemptsCount === 1) return 2;
  const accuracy =
    opts.totalAnswered > 0 ? (opts.totalCorrect / opts.totalAnswered) * 100 : 60;
  if (opts.attemptsCount === 2) {
    return accuracy >= 50 ? 3 : 2;
  }
  if (accuracy >= 75) return 4;
  if (accuracy >= 50) return Math.min(4, Math.max(2, opts.currentTier)) as DifficultyTier;
  return Math.max(1, opts.currentTier - 1) as DifficultyTier;
}

export async function getStudentProgression(
  userId: string | undefined,
  subject: string,
  topic?: string
): Promise<ProgressionState> {
  const topicKey = normalizeTopicKey(subject, topic);
  if (!userId) {
    return {
      topicKey,
      attemptsCount: 0,
      currentTier: 1,
      accuracyPercent: null,
      avgTimeSec: 0,
      seenQuestionIds: [],
      seenConcepts: [],
    };
  }

  const [progress, seenIds, recentHistory] = await Promise.all([
    prisma.studentTopicProgress.findUnique({
      where: { userId_topicKey: { userId, topicKey } },
    }),
    getSeenQuestionIds(userId),
    prisma.studentQuestionHistory.findMany({
      where: { userId, topicKey },
      orderBy: { lastAttemptedAt: "desc" },
      take: 25,
      select: { questionBankId: true },
    }),
  ]);

  const attemptsCount = progress?.attemptsCount ?? 0;
  const nextTier = computeNextTier({
    attemptsCount,
    currentTier: progress?.currentTier ?? 1,
    totalAnswered: progress?.totalAnswered ?? 0,
    totalCorrect: progress?.totalCorrect ?? 0,
  });

  const accuracyPercent =
    progress && progress.totalAnswered > 0
      ? Math.round((progress.totalCorrect / progress.totalAnswered) * 100)
      : null;

  const seenConcepts: string[] = [];
  if (recentHistory.length > 0) {
    const bankRows = await prisma.questionBank.findMany({
      where: { id: { in: recentHistory.map((h) => h.questionBankId) } },
      select: { topic: true, text: true },
      take: 15,
    });
    for (const r of bankRows) {
      seenConcepts.push(r.topic || r.text.slice(0, 60));
    }
  }

  return {
    topicKey,
    attemptsCount,
    currentTier: nextTier,
    accuracyPercent,
    avgTimeSec: progress?.avgTimeSec ?? 0,
    seenQuestionIds: Array.from(seenIds),
    seenConcepts,
  };
}

/**
 * DB-first question selection: selects validated, unseen questions for the
 * student's current progressive difficulty tier. Different students share
 * the same canonical QuestionBank IDs.
 */
export async function selectDbFirstQuestions(opts: {
  subject: string;
  topic?: string;
  language: string;
  targetTier: DifficultyTier;
  need: number;
  excludeIds: Set<string>;
  format?: QuestionType;
}): Promise<RichBilingualQuestion[]> {
  if (opts.need <= 0) return [];
  const topicWords = opts.topic?.split(/\s*-\s*/)[0]?.trim();

  const rows = await prisma.questionBank.findMany({
    where: {
      subject: opts.subject,
      validationStatus: "VALIDATED",
      id: { notIn: Array.from(opts.excludeIds) },
      reports: { none: {} },
      ...(opts.format ? { questionType: opts.format } : {}),
      ...(topicWords
        ? {
            OR: [
              { chapter: { contains: topicWords, mode: "insensitive" } },
              { topic: { contains: topicWords, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ difficultyTier: "desc" }, { timesUsed: "asc" }, { createdAt: "desc" }],
    take: Math.min(120, opts.need * 6),
  });

  // Prefer rows matching or closest to targetTier, and bilingual rows first
  const scored = rows
    .map((r) => {
      const tierDist = Math.abs((r.difficultyTier ?? 1) - opts.targetTier);
      const hasStructured = r.structuredData && typeof r.structuredData === "object" ? 0 : 1;
      const langMatch = r.language === "bilingual" || r.language === opts.language ? 0 : 1;
      return { r, score: tierDist * 10 + hasStructured * 3 + langMatch };
    })
    .sort((a, b) => a.score - b.score);

  const out: RichBilingualQuestion[] = [];
  for (const { r } of scored) {
    if (out.length >= opts.need) break;
    const options = Array.isArray(r.options) ? (r.options as unknown[]).map(String) : [];
    if (options.length !== 4 || options.some((o) => !o.trim())) continue;

    const sd = (r.structuredData && typeof r.structuredData === "object"
      ? r.structuredData
      : {}) as Partial<RichBilingualQuestion>;

    out.push({
      ...sd,
      id: r.id,
      canonicalId: r.id,
      subject: r.subject,
      chapter: r.chapter ?? sd.chapter ?? undefined,
      topic: r.topic ?? sd.topic ?? undefined,
      text: sd.textEn || r.text,
      textEn: sd.textEn || r.text,
      textHi: sd.textHi,
      options,
      optionsEn: sd.optionsEn || options,
      optionsHi: sd.optionsHi,
      correctIndex: r.correctIndex,
      explanation: r.explanation,
      difficulty: r.difficulty ?? undefined,
      difficultyTier: (r.difficultyTier as DifficultyTier) || 1,
      questionType: (r.questionType as QuestionType) || sd.questionType || "single_correct",
      ncertReference: r.ncertReference ?? sd.ncertReference ?? undefined,
      pyqConceptRef: r.pyqConceptRef ?? sd.pyqConceptRef ?? undefined,
      imageUrl: r.imageUrl ?? sd.imageUrl ?? undefined,
      semanticFingerprint: r.semanticFingerprint ?? undefined,
    });
  }

  return out;
}

/**
 * Synchronously persists validated AI-generated questions into QuestionBank
 * so every returned question carries its canonical QuestionBank.id.
 */
export async function persistValidatedQuestionsToBank(
  questions: RichBilingualQuestion[],
  language: string
): Promise<RichBilingualQuestion[]> {
  if (questions.length === 0) return [];
  const out: RichBilingualQuestion[] = [];

  for (const q of questions) {
    const fullText = formatFullQuestionStatement(q) || q.textEn || q.text;
    const normBase = [
      q.subject.trim().toLowerCase(),
      (q.chapter ?? "").trim().toLowerCase(),
      (q.topic ?? "").trim().toLowerCase(),
      fullText.trim().toLowerCase().replace(/\s+/g, " "),
      language,
    ].join("|");
    const contentHash = crypto.createHash("sha256").update(normBase).digest("hex");
    const semanticFingerprint = q.semanticFingerprint || computeSemanticFingerprint(q);

    try {
      const saved = await prisma.questionBank.upsert({
        where: { contentHash },
        update: { timesUsed: { increment: 1 } },
        create: {
          subject: q.subject,
          chapter: q.chapter,
          topic: q.topic,
          text: fullText,
          options: q.options,
          correctIndex: q.correctIndex,
          explanation: q.solutionEn || q.explanation,
          difficulty: q.difficulty || (q.difficultyTier && q.difficultyTier >= 3 ? "Hard" : q.difficultyTier === 2 ? "Medium" : "Easy"),
          language: q.optionsHi?.length === 4 ? "bilingual" : language,
          source: "AI_GENERATED",
          contentHash,
          questionType: q.questionType || "single_correct",
          structuredData: q as any,
          validationStatus: "VALIDATED",
          difficultyTier: q.difficultyTier ?? 1,
          semanticFingerprint,
          ncertReference: q.ncertReference || null,
          pyqConceptRef: q.pyqConceptRef || null,
          imageUrl: q.imageUrl || null,
        },
        select: { id: true },
      });

      out.push({
        ...q,
        id: saved.id,
        canonicalId: saved.id,
        semanticFingerprint,
      });
    } catch (err) {
      console.warn("[PracticeEngine] Failed to persist question to QuestionBank:", err);
    }
  }

  return out;
}

export async function recordQuizProgression(opts: {
  userId: string | undefined;
  subject: string;
  topic?: string;
  targetTier: DifficultyTier;
}): Promise<void> {
  if (!opts.userId) return;
  const topicKey = normalizeTopicKey(opts.subject, opts.topic);
  await prisma.studentTopicProgress.upsert({
    where: { userId_topicKey: { userId: opts.userId, topicKey } },
    update: {
      attemptsCount: { increment: 1 },
      currentTier: opts.targetTier,
    },
    create: {
      userId: opts.userId,
      topicKey,
      subject: opts.subject,
      topic: opts.topic || "General",
      attemptsCount: 1,
      currentTier: opts.targetTier,
    },
  });
}
