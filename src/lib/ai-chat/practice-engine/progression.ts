import crypto from "crypto";
import { prisma } from "@/lib/db";
import { formatFullQuestionStatement, type QuestionType } from "@/lib/ai-chat/quiz";
import { computeSemanticFingerprint, getSeenQuestionIds } from "./deduplicator";
import { validateRichQuestion } from "./validator";
import type {
  BilingualStatement,
  DifficultyTier,
  ProgressionState,
  RichBilingualQuestion,
} from "./types";

export function normalizeTopicKey(subject: string, topic?: string): string {
  const s = subject.trim().toLowerCase().replace(/\s+/g, "_");
  const t = (topic || "general").trim().toLowerCase().replace(/\s+/g, "_");
  return `${s}::${t}`;
}

export function isEnglishOnlyMode(language: string): boolean {
  const l = language.trim().toLowerCase();
  return l === "english" || l === "en";
}

export function projectQuestionForLanguage(
  q: RichBilingualQuestion,
  language: string
): RichBilingualQuestion {
  const canonicalId = q.canonicalId || q.id;
  if (isEnglishOnlyMode(language)) {
    const enStatements =
      q.statementsBilingual?.map((s) => (s.label ? `${s.label}. ${s.en}` : s.en)) ??
      q.statements;
    return {
      ...q,
      id: canonicalId,
      canonicalId,
      text: q.textEn || q.text,
      textEn: q.textEn || q.text,
      textHi: undefined,
      options: q.optionsEn || q.options,
      optionsEn: q.optionsEn || q.options,
      optionsHi: undefined,
      statements: enStatements,
      statementsBilingual: q.statementsBilingual?.map((s) => ({
        label: s.label,
        en: s.en,
        hi: "",
      })),
      assertionText: q.assertionEn || q.assertionText,
      assertionHi: undefined,
      reasonText: q.reasonEn || q.reasonText,
      reasonHi: undefined,
      explainQuestionHi: undefined,
      conceptHi: undefined,
      solutionHi: undefined,
      explanationHi: undefined,
      distractorAnalysis: q.distractorAnalysis?.map((d) => ({
        optionIndex: d.optionIndex,
        label: d.label,
        reasonEn: d.reasonEn,
      })),
    };
  }
  // Hindi / Bilingual mode: both EN and HI linked to the same canonical question
  return {
    ...q,
    id: canonicalId,
    canonicalId,
  };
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
    const ids = recentHistory.map((h) => h.questionBankId);
    const bankRows = await prisma.questionBank.findMany({
      where: {
        OR: [{ id: { in: ids } }, { canonicalQuestionId: { in: ids } }],
      },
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
 * DB-first question selection with strict language-separated records:
 * - English mode: returns English-only records (language in ["en", "english"]).
 * - Hindi mode: merges paired `en` + `hi` records sharing `canonicalQuestionId`
 *   into ONE bilingual quiz question.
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
  const englishOnly = isEnglishOnlyMode(opts.language);
  const excludeList = Array.from(opts.excludeIds);

  const rows = await prisma.questionBank.findMany({
    where: {
      subject: opts.subject,
      validationStatus: "VALIDATED",
      id: { notIn: excludeList },
      OR: [
        { canonicalQuestionId: null },
        { canonicalQuestionId: { notIn: excludeList } },
      ],
      reports: { none: {} },
      ...(englishOnly
        ? { language: { in: ["en", "english"] } }
        : { language: { in: ["en", "hi", "english", "hindi", "bilingual"] } }),
      ...(opts.format ? { questionType: opts.format } : {}),
      ...(topicWords
        ? {
            AND: [
              {
                OR: [
                  { chapter: { contains: topicWords, mode: "insensitive" } },
                  { topic: { contains: topicWords, mode: "insensitive" } },
                ],
              },
            ],
          }
        : {}),
    },
    orderBy: [{ difficultyTier: "desc" }, { timesUsed: "asc" }, { createdAt: "desc" }],
    take: Math.min(200, opts.need * 10),
  });

  if (englishOnly) {
    const scored = rows
      .map((r) => {
        const tierDist = Math.abs((r.difficultyTier ?? 1) - opts.targetTier);
        const isNewSep = r.language === "en" && r.canonicalQuestionId ? 0 : 2;
        return { r, score: tierDist * 10 + isNewSep };
      })
      .sort((a, b) => a.score - b.score);

    const out: RichBilingualQuestion[] = [];
    const seenCanon = new Set<string>();
    for (const { r } of scored) {
      if (out.length >= opts.need) break;
      const canonId = r.canonicalQuestionId || r.id;
      if (seenCanon.has(canonId)) continue;
      seenCanon.add(canonId);

      const options = Array.isArray(r.options) ? (r.options as unknown[]).map(String) : [];
      if (options.length !== 4 || options.some((o) => !o.trim())) continue;
      const sd = (r.structuredData && typeof r.structuredData === "object"
        ? r.structuredData
        : {}) as Partial<RichBilingualQuestion>;

      out.push(
        projectQuestionForLanguage(
          {
            ...sd,
            id: canonId,
            canonicalId: canonId,
            subject: r.subject,
            chapter: r.chapter ?? sd.chapter ?? undefined,
            topic: r.topic ?? sd.topic ?? undefined,
            text: sd.textEn || r.text,
            textEn: sd.textEn || r.text,
            options,
            optionsEn: sd.optionsEn || options,
            correctIndex: r.correctIndex,
            explanation: r.explanation,
            solutionEn: sd.solutionEn || r.explanation,
            difficulty: r.difficulty ?? undefined,
            difficultyTier: (r.difficultyTier as DifficultyTier) || 1,
            questionType: (r.questionType as QuestionType) || sd.questionType || "single_correct",
            ncertReference: r.ncertReference ?? sd.ncertReference ?? undefined,
            pyqConceptRef: r.pyqConceptRef ?? sd.pyqConceptRef ?? undefined,
            imageUrl: r.imageUrl ?? sd.imageUrl ?? undefined,
            semanticFingerprint: r.semanticFingerprint ?? undefined,
          },
          "english"
        )
      );
    }
    return out;
  }

  // Hindi / Bilingual mode: group by canonicalQuestionId and pair EN + HI records
  const byCanon = new Map<string, { en?: (typeof rows)[number]; hi?: (typeof rows)[number]; legacy?: (typeof rows)[number] }>();
  for (const r of rows) {
    const canonId = r.canonicalQuestionId || r.id;
    const bucket = byCanon.get(canonId) || {};
    if (r.language === "en") bucket.en = r;
    else if (r.language === "hi") bucket.hi = r;
    else bucket.legacy = r;
    byCanon.set(canonId, bucket);
  }

  const candidates = Array.from(byCanon.entries())
    .map(([canonId, pair]) => {
      const hasBoth = pair.en && pair.hi ? 0 : 1;
      const primary = pair.en || pair.hi || pair.legacy!;
      const tierDist = Math.abs((primary.difficultyTier ?? 1) - opts.targetTier);
      return { canonId, pair, primary, score: hasBoth * 20 + tierDist * 10 };
    })
    .sort((a, b) => a.score - b.score);

  const out: RichBilingualQuestion[] = [];
  for (const { canonId, pair, primary } of candidates) {
    if (out.length >= opts.need) break;
    const enRow = pair.en || pair.legacy;
    const hiRow = pair.hi;
    const baseRow = enRow || hiRow || primary;
    const enOpts = Array.isArray(baseRow.options) ? (baseRow.options as unknown[]).map(String) : [];
    const hiOpts = hiRow && Array.isArray(hiRow.options) ? (hiRow.options as unknown[]).map(String) : undefined;
    if (enOpts.length !== 4 || enOpts.some((o) => !o.trim())) continue;

    const enSd = (enRow?.structuredData && typeof enRow.structuredData === "object"
      ? enRow.structuredData
      : {}) as Partial<RichBilingualQuestion> & { statementsEn?: string[] };
    const hiSd = (hiRow?.structuredData && typeof hiRow.structuredData === "object"
      ? hiRow.structuredData
      : {}) as Partial<RichBilingualQuestion> & { statementsHi?: string[] };

    let statementsBilingual: BilingualStatement[] | undefined = enSd.statementsBilingual;
    if (!statementsBilingual && enSd.statementsEn?.length) {
      statementsBilingual = enSd.statementsEn.map((enText, idx) => ({
        label: ["I", "II", "III", "IV", "V"][idx] || String(idx + 1),
        en: enText,
        hi: hiSd.statementsHi?.[idx] || "",
      }));
    }

    out.push({
      ...enSd,
      id: canonId,
      canonicalId: canonId,
      subject: baseRow.subject,
      chapter: baseRow.chapter ?? enSd.chapter ?? undefined,
      topic: baseRow.topic ?? enSd.topic ?? undefined,
      text: enSd.textEn || baseRow.text,
      textEn: enSd.textEn || baseRow.text,
      textHi: hiSd.textHi || hiRow?.text || enSd.textHi,
      options: enOpts,
      optionsEn: enSd.optionsEn || enOpts,
      optionsHi: hiOpts || hiSd.optionsHi || enSd.optionsHi,
      statementsBilingual,
      assertionEn: enSd.assertionEn || enSd.assertionText,
      assertionHi: hiSd.assertionHi || enSd.assertionHi,
      reasonEn: enSd.reasonEn || enSd.reasonText,
      reasonHi: hiSd.reasonHi || enSd.reasonHi,
      correctIndex: baseRow.correctIndex,
      explanation: baseRow.explanation,
      explainQuestionEn: enSd.explainQuestionEn,
      explainQuestionHi: hiSd.explainQuestionHi || enSd.explainQuestionHi,
      conceptEn: enSd.conceptEn,
      conceptHi: hiSd.conceptHi || enSd.conceptHi,
      solutionEn: enSd.solutionEn || enRow?.explanation || baseRow.explanation,
      solutionHi: hiSd.solutionHi || hiRow?.explanation || enSd.solutionHi,
      difficulty: baseRow.difficulty ?? undefined,
      difficultyTier: (baseRow.difficultyTier as DifficultyTier) || 1,
      questionType: (baseRow.questionType as QuestionType) || enSd.questionType || "single_correct",
      ncertReference: baseRow.ncertReference ?? enSd.ncertReference ?? undefined,
      pyqConceptRef: baseRow.pyqConceptRef ?? enSd.pyqConceptRef ?? undefined,
      imageUrl: baseRow.imageUrl ?? enSd.imageUrl ?? undefined,
      semanticFingerprint: baseRow.semanticFingerprint ?? undefined,
    });
  }

  return out;
}

/**
 * Transactionally persists TWO separate language-specific QuestionBank records
 * (`language = "en"` and `language = "hi"`) linked by one `canonicalQuestionId`.
 * Rolls back if either record fails validation or database insertion.
 */
export async function persistValidatedQuestionsToBank(
  questions: RichBilingualQuestion[],
  requestedLanguage: string
): Promise<RichBilingualQuestion[]> {
  if (questions.length === 0) return [];
  const out: RichBilingualQuestion[] = [];

  for (const rawQ of questions) {
    // Enforce strict bilingual validation so both EN and HI records are valid
    const check = validateRichQuestion(rawQ, { requireBilingual: true });
    if (!check.valid || !check.bilingualComplete) {
      console.warn("[PracticeEngine] Skipping question missing valid EN+HI pair:", check.reasons);
      continue;
    }

    const q = check.question;
    const canonicalQuestionId = q.canonicalId || crypto.randomUUID();
    const semanticFingerprint = q.semanticFingerprint || computeSemanticFingerprint(q);
    const difficultyLabel =
      q.difficulty ||
      (q.difficultyTier && q.difficultyTier >= 3
        ? "Hard"
        : q.difficultyTier === 2
          ? "Medium"
          : "Easy");

    const enStem = formatFullQuestionStatement({
      ...q,
      text: q.textEn || q.text,
      statements:
        q.statementsBilingual?.map((s) => (s.label ? `${s.label}. ${s.en}` : s.en)) ??
        q.statements,
      assertionText: q.assertionEn || q.assertionText,
      reasonText: q.reasonEn || q.reasonText,
    }) || q.textEn || q.text;

    const hiStem = formatFullQuestionStatement({
      ...q,
      text: q.textHi || q.text,
      statements:
        q.statementsBilingual?.map((s) => (s.label ? `${s.label}. ${s.hi}` : s.hi)) ??
        undefined,
      assertionText: q.assertionHi || undefined,
      reasonText: q.reasonHi || undefined,
    }) || q.textHi || "";

    const enHash = crypto
      .createHash("sha256")
      .update(`${q.subject}|${q.chapter ?? ""}|${q.topic ?? ""}|${enStem}|en`)
      .digest("hex");
    const hiHash = crypto
      .createHash("sha256")
      .update(`${q.subject}|${q.chapter ?? ""}|${q.topic ?? ""}|${hiStem}|hi`)
      .digest("hex");

    const enOptions = q.optionsEn || q.options;
    const hiOptions = q.optionsHi!;
    const enExplanation = q.solutionEn || q.explanation;
    const hiExplanation = q.solutionHi || q.explanationHi!;

    const enStructured = {
      questionType: q.questionType || "single_correct",
      textEn: q.textEn || q.text,
      statementsEn: q.statementsBilingual?.map((s) => s.en) ?? q.statements,
      optionsEn: enOptions,
      assertionEn: q.assertionEn || q.assertionText,
      reasonEn: q.reasonEn || q.reasonText,
      explainQuestionEn: q.explainQuestionEn || q.explainQuestion,
      conceptEn: q.conceptEn || q.concept,
      solutionEn: enExplanation,
      distractorAnalysis: q.distractorAnalysis?.map((d) => ({
        optionIndex: d.optionIndex,
        label: d.label,
        reasonEn: d.reasonEn,
      })),
      columnI: q.columnI,
      columnII: q.columnII,
      columnIII: q.columnIII,
      sequenceItems: q.sequenceItems,
      tableHeaders: q.tableHeaders,
      tableRows: q.tableRows,
      flowchartSteps: q.flowchartSteps,
      passage: q.passage,
      ncertReference: q.ncertReference,
      pyqConceptRef: q.pyqConceptRef,
    };

    const hiStructured = {
      questionType: q.questionType || "single_correct",
      textHi: q.textHi,
      statementsHi: q.statementsBilingual?.map((s) => s.hi),
      optionsHi: hiOptions,
      assertionHi: q.assertionHi,
      reasonHi: q.reasonHi,
      explainQuestionHi: q.explainQuestionHi,
      conceptHi: q.conceptHi,
      solutionHi: hiExplanation,
      distractorAnalysis: q.distractorAnalysis?.map((d) => ({
        optionIndex: d.optionIndex,
        label: d.label,
        reasonHi: d.reasonHi,
      })),
      ncertReference: q.ncertReference,
      pyqConceptRef: q.pyqConceptRef,
    };

    try {
      await prisma.$transaction(async (tx) => {
        await tx.questionBank.upsert({
          where: { contentHash: enHash },
          update: { timesUsed: { increment: 1 } },
          create: {
            canonicalQuestionId,
            language: "en",
            subject: q.subject,
            chapter: q.chapter,
            topic: q.topic,
            text: enStem,
            options: enOptions,
            correctIndex: q.correctIndex,
            explanation: enExplanation,
            difficulty: difficultyLabel,
            source: "AI_GENERATED",
            contentHash: enHash,
            questionType: q.questionType || "single_correct",
            structuredData: enStructured as any,
            validationStatus: "VALIDATED",
            difficultyTier: q.difficultyTier ?? 1,
            semanticFingerprint,
            ncertReference: q.ncertReference || null,
            pyqConceptRef: q.pyqConceptRef || null,
            imageUrl: q.imageUrl || null,
          },
        });

        await tx.questionBank.upsert({
          where: { contentHash: hiHash },
          update: { timesUsed: { increment: 1 } },
          create: {
            canonicalQuestionId,
            language: "hi",
            subject: q.subject,
            chapter: q.chapter,
            topic: q.topic,
            text: hiStem,
            options: hiOptions,
            correctIndex: q.correctIndex,
            explanation: hiExplanation,
            difficulty: difficultyLabel,
            source: "AI_GENERATED",
            contentHash: hiHash,
            questionType: q.questionType || "single_correct",
            structuredData: hiStructured as any,
            validationStatus: "VALIDATED",
            difficultyTier: q.difficultyTier ?? 1,
            semanticFingerprint,
            ncertReference: q.ncertReference || null,
            pyqConceptRef: q.pyqConceptRef || null,
            imageUrl: q.imageUrl || null,
          },
        });
      });

      out.push(
        projectQuestionForLanguage(
          {
            ...q,
            id: canonicalQuestionId,
            canonicalId: canonicalQuestionId,
            semanticFingerprint,
          },
          requestedLanguage
        )
      );
    } catch (err) {
      console.warn("[PracticeEngine] Transactional EN+HI save rolled back:", err);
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
