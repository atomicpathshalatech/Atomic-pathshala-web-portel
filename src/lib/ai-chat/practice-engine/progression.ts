import crypto from "crypto";
import { prisma } from "@/lib/db";
import { formatFullQuestionStatement, type QuestionType } from "@/lib/ai-chat/quiz";
import { normalizePracticeLanguage, type NormalizedLanguage } from "@/lib/ai-chat/language";
import { computeSemanticFingerprint, getSeenQuestionIds } from "./deduplicator";
import {
  hasDevanagari,
  normalizeBilingualOptions,
  translateStandardStemToEnglish,
} from "./bilingual-normalizer";
import { enrichMissingEnglishStatements } from "./bilingual-translator";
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
  return normalizePracticeLanguage(language) === "en";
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
  const baseTier = Math.max(1, Math.min(4, opts.currentTier || 1)) as DifficultyTier;
  // Never increase difficulty just because a student opened another quiz without answering enough questions
  if (opts.attemptsCount <= 0 || opts.totalAnswered < 3) {
    return baseTier;
  }

  const accuracy = (opts.totalCorrect / opts.totalAnswered) * 100;
  // Do not increase difficulty when consistently answering incorrectly; step down instead
  if (accuracy < 45) {
    return Math.max(1, baseTier - 1) as DifficultyTier;
  }
  // Allow moving from foundational Tier 1 -> Tier 2 once student shows >= 60% on >= 5 questions
  if (baseTier === 1 && accuracy >= 60 && opts.totalAnswered >= 5) {
    return 2;
  }
  // Hold current tier in moderate accuracy band
  if (accuracy < 70) {
    return baseTier;
  }
  // Mastery-justified progression
  if (accuracy >= 85 && opts.attemptsCount >= 2 && opts.totalAnswered >= 8) {
    return Math.min(4, baseTier + 1) as DifficultyTier;
  }
  return Math.min(3, baseTier + 1) as DifficultyTier;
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
 * - English mode (`en`): returns English-only records.
 * - Hindi mode (`hi`): ONLY returns canonical questions that have a validated
 *   `hi` record paired with its `en` record via `canonicalQuestionId`.
 *   NEVER silently returns English-only legacy rows in Hindi mode.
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
  const topicParts = (opts.topic || "").split(/\s*-\s*/).map((s) => s.trim()).filter(Boolean);
  const topicWords = topicParts[0];
  const subtopicWords = topicParts.length > 1 ? topicParts.slice(1).join(" - ") : undefined;
  const minTier = opts.targetTier >= 3 ? 3 : 1;
  const englishOnly = isEnglishOnlyMode(opts.language);
  const excludeList = Array.from(opts.excludeIds);

  const topicFilter = subtopicWords
    ? {
        AND: [
          {
            OR: [
              { chapter: { contains: topicWords!, mode: "insensitive" as const } },
              { topic: { contains: topicWords!, mode: "insensitive" as const } },
            ],
          },
          {
            OR: [
              { topic: { contains: subtopicWords, mode: "insensitive" as const } },
              { text: { contains: subtopicWords, mode: "insensitive" as const } },
            ],
          },
        ],
      }
    : topicWords
      ? {
          AND: [
            {
              OR: [
                { chapter: { contains: topicWords, mode: "insensitive" as const } },
                { topic: { contains: topicWords, mode: "insensitive" as const } },
              ],
            },
          ],
        }
      : {};

  if (englishOnly) {
    const rows = await prisma.questionBank.findMany({
      where: {
        subject: opts.subject,
        validationStatus: "VALIDATED",
        difficultyTier: { gte: minTier },
        language: { in: ["en", "english"] },
        id: { notIn: excludeList },
        OR: [
          { canonicalQuestionId: null },
          { canonicalQuestionId: { notIn: excludeList } },
        ],
        reports: { none: {} },
        ...(opts.format ? { questionType: opts.format } : {}),
        ...topicFilter,
      },
      orderBy: [{ difficultyTier: "desc" }, { timesUsed: "asc" }, { createdAt: "desc" }],
      take: Math.min(200, opts.need * 8),
    });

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
          "en"
        )
      );
    }
    return out;
  }

  // Hindi mode: ONLY select canonical questions with a validated `hi` record
  const hiRows = await prisma.questionBank.findMany({
    where: {
      subject: opts.subject,
      validationStatus: "VALIDATED",
      difficultyTier: { gte: minTier },
      language: { in: ["hi", "hindi"] },
      canonicalQuestionId: { not: null, notIn: excludeList },
      id: { notIn: excludeList },
      reports: { none: {} },
      ...(opts.format ? { questionType: opts.format } : {}),
      ...topicFilter,
    },
    orderBy: [{ difficultyTier: "desc" }, { timesUsed: "asc" }, { createdAt: "desc" }],
    take: Math.min(120, opts.need * 6),
  });

  let merged: RichBilingualQuestion[] = [];
  if (hiRows.length > 0) {
    const canonIds = Array.from(
      new Set(hiRows.map((r) => r.canonicalQuestionId).filter((id): id is string => Boolean(id)))
    );
    const enRows = await prisma.questionBank.findMany({
      where: {
        canonicalQuestionId: { in: canonIds },
        language: "en",
        validationStatus: "VALIDATED",
      },
    });
    const enByCanon = new Map(enRows.map((r) => [r.canonicalQuestionId!, r]));
    merged = mergeCanonicalPairs(hiRows, enByCanon, opts.targetTier, opts.need);
  }
  if (merged.length >= opts.need) return merged;

  // Fallback to validated legacy `language: "hindi"` rows (genuinely in Hindi, NEVER English-only)
  const usedIds = new Set(merged.map((m) => m.canonicalId || m.id));
  const legacyHiRows = await prisma.questionBank.findMany({
    where: {
      subject: opts.subject,
      validationStatus: "VALIDATED",
      difficultyTier: { gte: minTier },
      language: "hindi",
      id: { notIn: [...excludeList, ...usedIds] },
      reports: { none: {} },
      ...(opts.format ? { questionType: opts.format } : {}),
      ...topicFilter,
    },
    orderBy: [{ difficultyTier: "desc" }, { timesUsed: "asc" }, { createdAt: "desc" }],
    take: Math.min(120, (opts.need - merged.length) * 4),
  });

  for (const r of legacyHiRows) {
    if (merged.length >= opts.need) break;
    const optsArr = Array.isArray(r.options) ? (r.options as unknown[]).map(String) : [];
    if (optsArr.length !== 4 || optsArr.some((o) => !o.trim())) continue;
    // Ensure the legacy row actually contains Hindi/Devanagari stem
    if (!hasDevanagari(r.text)) continue;

    // Normalize standard NEET structural English options into Hindi & preserve empty English slots for Devanagari options so AI translator fills them
    const normOpts = normalizeBilingualOptions(
      optsArr.map((o) => (hasDevanagari(o) ? "" : o)),
      optsArr
    );
    if (!normOpts.allOptionsBilingualReady) continue;

    const explIsHi = hasDevanagari(r.explanation);
    const sd = (r.structuredData && typeof r.structuredData === "object" ? r.structuredData : {}) as any;
    const derivedTextEn =
      (typeof sd.textEn === "string" && sd.textEn.trim() && !hasDevanagari(sd.textEn) ? sd.textEn.trim() : "") ||
      translateStandardStemToEnglish(r.text) ||
      "";

    merged.push({
      ...sd,
      id: r.id,
      canonicalId: r.id,
      subject: r.subject,
      chapter: r.chapter ?? undefined,
      topic: r.topic ?? undefined,
      text: derivedTextEn || r.text,
      textEn: derivedTextEn,
      textHi: r.text,
      options: normOpts.optionsHi,
      optionsEn: normOpts.optionsEn,
      optionsHi: normOpts.optionsHi,
      correctIndex: r.correctIndex,
      explanation: r.explanation,
      solutionEn: sd.solutionEn || (explIsHi ? "" : r.explanation),
      solutionHi: sd.solutionHi || r.explanation,
      difficulty: r.difficulty ?? undefined,
      difficultyTier: (r.difficultyTier as DifficultyTier) || 1,
      questionType: (r.questionType as QuestionType) || "single_correct",
      ncertReference: r.ncertReference ?? undefined,
      pyqConceptRef: r.pyqConceptRef ?? undefined,
    });
  }

  if (!isEnglishOnlyMode(opts.language)) {
    await enrichMissingEnglishStatements(merged);
  }

  return merged;
}

function mergeCanonicalPairs(
  hiRows: Array<any>,
  enByCanon: Map<string, any>,
  targetTier: DifficultyTier,
  limit: number
): RichBilingualQuestion[] {
  const scored = hiRows
    .filter((hi) => hi.canonicalQuestionId && enByCanon.has(hi.canonicalQuestionId))
    .map((hi) => ({
      hi,
      en: enByCanon.get(hi.canonicalQuestionId!)!,
      dist: Math.abs((hi.difficultyTier ?? 1) - targetTier),
    }))
    .sort((a, b) => a.dist - b.dist);

  const out: RichBilingualQuestion[] = [];
  const seen = new Set<string>();
  for (const { hi, en } of scored) {
    if (out.length >= limit) break;
    const canonId = hi.canonicalQuestionId as string;
    if (seen.has(canonId)) continue;
    seen.add(canonId);

    const enOpts = Array.isArray(en.options) ? (en.options as unknown[]).map(String) : [];
    const hiOpts = Array.isArray(hi.options) ? (hi.options as unknown[]).map(String) : [];
    if (enOpts.length !== 4 || hiOpts.length !== 4) continue;
    if (enOpts.some((o) => !o.trim()) || hiOpts.some((o) => !o.trim())) continue;

    const enSd = (en.structuredData && typeof en.structuredData === "object" ? en.structuredData : {}) as any;
    const hiSd = (hi.structuredData && typeof hi.structuredData === "object" ? hi.structuredData : {}) as any;

    const statementsBilingual: BilingualStatement[] | undefined = Array.isArray(enSd.statementsEn)
      ? enSd.statementsEn.map((enText: string, idx: number) => ({
          label: ["I", "II", "III", "IV", "V"][idx] || String(idx + 1),
          en: enText,
          hi: hiSd.statementsHi?.[idx] || "",
        }))
      : undefined;

    const enDistractors: any[] = Array.isArray(enSd.distractorAnalysis) ? enSd.distractorAnalysis : [];
    const hiDistractors: any[] = Array.isArray(hiSd.distractorAnalysis) ? hiSd.distractorAnalysis : [];
    const distractorAnalysis =
      enDistractors.length > 0
        ? enDistractors.map((d, idx) => {
            const optIdx = d.optionIndex ?? idx;
            const lbl = d.label || String.fromCharCode(65 + idx);
            const matchedHi =
              hiDistractors.find(
                (h) => (h.optionIndex !== undefined && h.optionIndex === optIdx) || (h.label && h.label === lbl)
              ) ?? hiDistractors[idx];
            return {
              optionIndex: optIdx,
              label: lbl,
              reasonEn: d.reasonEn || "",
              reasonHi: matchedHi?.reasonHi || d.reasonHi || "",
            };
          })
        : hiDistractors.map((h, idx) => ({
            optionIndex: h.optionIndex ?? idx,
            label: h.label || String.fromCharCode(65 + idx),
            reasonEn: h.reasonEn || "",
            reasonHi: h.reasonHi || "",
          }));

    const columnIBilingual =
      Array.isArray(enSd.columnIBilingual) && enSd.columnIBilingual.length > 0
        ? enSd.columnIBilingual
        : Array.isArray(hiSd.columnIHi) && hiSd.columnIHi.length > 0
          ? hiSd.columnIHi
          : Array.isArray(enSd.columnI)
            ? enSd.columnI.map((c: any, idx: number) => ({
                label: c.label || String.fromCharCode(65 + idx),
                en: c.text || "",
                hi: hiSd.columnIHi?.[idx]?.hi || "",
              }))
            : undefined;

    const columnIIBilingual =
      Array.isArray(enSd.columnIIBilingual) && enSd.columnIIBilingual.length > 0
        ? enSd.columnIIBilingual
        : Array.isArray(hiSd.columnIIHi) && hiSd.columnIIHi.length > 0
          ? hiSd.columnIIHi
          : Array.isArray(enSd.columnII)
            ? enSd.columnII.map((c: any, idx: number) => ({
                label: c.label || ["P", "Q", "R", "S"][idx] || String(idx + 1),
                en: c.text || "",
                hi: hiSd.columnIIHi?.[idx]?.hi || "",
              }))
            : undefined;

    out.push({
      ...enSd,
      id: canonId,
      canonicalId: canonId,
      subject: en.subject,
      chapter: en.chapter ?? undefined,
      topic: en.topic ?? undefined,
      text: enSd.textEn || en.text,
      textEn: enSd.textEn || en.text,
      textHi: hiSd.textHi || hi.text,
      options: enOpts,
      optionsEn: enSd.optionsEn || enOpts,
      optionsHi: hiSd.optionsHi || hiOpts,
      statementsBilingual,
      columnIBilingual,
      columnIIBilingual,
      passageEn: enSd.passageEn || enSd.passage,
      passageHi: hiSd.passageHi,
      assertionEn: enSd.assertionEn || enSd.assertionText,
      assertionHi: hiSd.assertionHi,
      reasonEn: enSd.reasonEn || enSd.reasonText,
      reasonHi: hiSd.reasonHi,
      correctIndex: en.correctIndex,
      explanation: en.explanation,
      explainQuestionEn: enSd.explainQuestionEn,
      explainQuestionHi: hiSd.explainQuestionHi,
      conceptEn: enSd.conceptEn,
      conceptHi: hiSd.conceptHi,
      solutionEn: enSd.solutionEn || en.explanation,
      solutionHi: hiSd.solutionHi || hi.explanation,
      distractorAnalysis,
      difficulty: en.difficulty ?? undefined,
      difficultyTier: (en.difficultyTier as DifficultyTier) || 1,
      questionType: (en.questionType as QuestionType) || enSd.questionType || "single_correct",
      ncertReference: en.ncertReference ?? enSd.ncertReference ?? undefined,
      pyqConceptRef: en.pyqConceptRef ?? enSd.pyqConceptRef ?? undefined,
      imageUrl: en.imageUrl ?? undefined,
      semanticFingerprint: en.semanticFingerprint ?? undefined,
    });
  }

  return out;
}

/**
 * Fetches language-projected versions for an existing list of canonical IDs
 * when a student switches display language mid-session without duplicating attempts.
 */
export async function fetchQuestionsByCanonicalIds(
  canonicalIds: string[],
  language: NormalizedLanguage
): Promise<{ questions: RichBilingualQuestion[]; missingHindiIds: string[] }> {
  const cleanIds = canonicalIds.filter(Boolean);
  if (cleanIds.length === 0) return { questions: [], missingHindiIds: [] };

  const rows = await prisma.questionBank.findMany({
    where: {
      OR: [{ canonicalQuestionId: { in: cleanIds } }, { id: { in: cleanIds } }],
      validationStatus: "VALIDATED",
      language: language === "en" ? "en" : { in: ["en", "hi"] },
    },
  });

  if (language === "en") {
    const out: RichBilingualQuestion[] = [];
    for (const id of cleanIds) {
      const r = rows.find((x) => (x.canonicalQuestionId === id || x.id === id) && x.language === "en");
      if (!r) continue;
      const sd = (r.structuredData && typeof r.structuredData === "object" ? r.structuredData : {}) as any;
      const opts = Array.isArray(r.options) ? (r.options as unknown[]).map(String) : [];
      out.push(
        projectQuestionForLanguage(
          {
            ...sd,
            id,
            canonicalId: id,
            subject: r.subject,
            chapter: r.chapter ?? undefined,
            topic: r.topic ?? undefined,
            text: sd.textEn || r.text,
            textEn: sd.textEn || r.text,
            options: opts,
            optionsEn: sd.optionsEn || opts,
            correctIndex: r.correctIndex,
            explanation: r.explanation,
            solutionEn: sd.solutionEn || r.explanation,
            questionType: (r.questionType as QuestionType) || "single_correct",
          },
          "en"
        )
      );
    }
    return { questions: out, missingHindiIds: [] };
  }

  const enByCanon = new Map(
    rows.filter((r) => r.language === "en" && r.canonicalQuestionId).map((r) => [r.canonicalQuestionId!, r])
  );
  const hiRows = rows.filter((r) => r.language === "hi" && r.canonicalQuestionId);
  const merged = mergeCanonicalPairs(hiRows, enByCanon, 2, cleanIds.length);
  // Preserve exact canonicalIds input order so mid-quiz language switching never scrambles answersByIndex
  const mergedByCanon = new Map(merged.map((m) => [m.canonicalId || m.id, m]));
  const ordered = cleanIds
    .map((id) => mergedByCanon.get(id))
    .filter((q): q is RichBilingualQuestion => Boolean(q));
  const foundSet = new Set(ordered.map((m) => m.canonicalId));
  const missingHindiIds = cleanIds.filter((id) => !foundSet.has(id));
  return { questions: ordered, missingHindiIds };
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
  let dbFailureCount = 0;
  let lastDbError: unknown;

  for (const rawQ of questions) {
    const englishOnlyReq = isEnglishOnlyMode(requestedLanguage);
    // In English mode, do NOT block a valid English quiz if Hindi translation is absent.
    // In Hindi mode, strictly require valid EN + HI pair.
    const check = validateRichQuestion(rawQ, { requireBilingual: !englishOnlyReq });
    if (!check.valid) {
      console.warn("[PracticeEngine] Skipping invalid question:", check.reasons);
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

    const enOptions = q.optionsEn || q.options;
    const enExplanation = q.solutionEn || q.explanation;
    const enHash = crypto
      .createHash("sha256")
      .update(`${q.subject}|${q.chapter ?? ""}|${q.topic ?? ""}|${enStem}|en`)
      .digest("hex");

    const hasValidHi = check.bilingualComplete && Boolean(q.optionsHi?.length === 4);
    const hiStem = hasValidHi
      ? formatFullQuestionStatement({
          ...q,
          text: q.textHi || q.text,
          statements:
            q.statementsBilingual?.map((s) => (s.label ? `${s.label}. ${s.hi}` : s.hi)) ??
            undefined,
          assertionText: q.assertionHi || undefined,
          reasonText: q.reasonHi || undefined,
        }) || q.textHi || ""
      : "";
    const hiHash = hasValidHi
      ? crypto
          .createHash("sha256")
          .update(`${q.subject}|${q.chapter ?? ""}|${q.topic ?? ""}|${hiStem}|hi`)
          .digest("hex")
      : "";
    const hiOptions = q.optionsHi ?? [];
    const hiExplanation = q.solutionHi || q.explanationHi || "";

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
      passageEn: q.passageEn || q.passage,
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
      passageHi: q.passageHi,
      columnIHi: q.columnIBilingual,
      columnIIHi: q.columnIIBilingual,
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
      let resolvedCanonId = canonicalQuestionId;
      await prisma.$transaction(async (tx) => {
        const savedEn = await tx.questionBank.upsert({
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
          select: { id: true, canonicalQuestionId: true },
        });
        resolvedCanonId = savedEn.canonicalQuestionId || canonicalQuestionId;
        if (!savedEn.canonicalQuestionId) {
          await tx.questionBank.update({
            where: { id: savedEn.id },
            data: { canonicalQuestionId: resolvedCanonId },
          });
        }

        if (hasValidHi) {
          await tx.questionBank.upsert({
            where: { contentHash: hiHash },
            update: {
              canonicalQuestionId: resolvedCanonId,
              timesUsed: { increment: 1 },
            },
            create: {
              canonicalQuestionId: resolvedCanonId,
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
        }
      });

      out.push(
        projectQuestionForLanguage(
          {
            ...q,
            id: resolvedCanonId,
            canonicalId: resolvedCanonId,
            semanticFingerprint,
          },
          requestedLanguage
        )
      );
    } catch (err) {
      dbFailureCount += 1;
      lastDbError = err;
      console.warn("[PracticeEngine] Transactional EN+HI save rolled back:", err);
    }
  }

  if (out.length === 0 && dbFailureCount > 0) {
    throw lastDbError instanceof Error ? lastDbError : new Error("QuestionBank database save failed");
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
