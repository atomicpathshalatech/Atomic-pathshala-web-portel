import crypto from "crypto";
import {
  getEntriesForSubject,
  parseQuizJson,
  QUESTION_TYPE_LABELS,
  type QuestionType,
  type QuizConfigEntry,
  type QuizLevel,
  type QuizQuestion,
} from "@/lib/ai-chat/quiz";
import { normalizePracticeLanguage, type NormalizedLanguage } from "@/lib/ai-chat/language";
import { hasDevanagari, isLanguageNeutralOption } from "./bilingual-normalizer";
import { repairBilingualQuestion } from "./bilingual-repair";
import { retrieveTopicContext } from "./context-retriever";
import { isSemanticDuplicate, recordStudentExposure } from "./deduplicator";
import {
  getStudentProgression,
  persistValidatedQuestionsToBank,
  recordQuizProgression,
  selectDbFirstQuestions,
} from "./progression";
import { buildAdvancedPracticePrompt } from "./prompt-builder";
import { resolvePromptBundle } from "./prompt-registry";
import {
  executeWithProviderFailover,
  type AiProviderAdapter,
} from "./provider-adapter";
import { validateRichQuestion } from "./validator";
import type { RichBilingualQuestion, TopicContext } from "./types";

export type GenerationJobState =
  | "QUEUED"
  | "VALIDATING"
  | "RETRIEVING"
  | "GENERATING"
  | "TRANSLATING"
  | "VERIFYING"
  | "SAVING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED";

export type GenerationErrorCode =
  | "AUTH_REQUIRED"
  | "INVALID_SUBJECT"
  | "INVALID_LANGUAGE"
  | "INVALID_TOPIC"
  | "DAILY_LIMIT_REACHED"
  | "PROVIDER_TIMEOUT"
  | "INVALID_API_KEY"
  | "QUOTA_EXHAUSTED"
  | "MALFORMED_OUTPUT"
  | "EMPTY_GENERATION"
  | "MISSING_HINDI_TRANSLATION"
  | "INSUFFICIENT_VERIFIED_QUESTIONS"
  | "DB_SAVE_FAILED"
  | "QUIZ_CREATION_FAILED"
  | "INTERNAL_ERROR";

export interface GlobalGenerationRequest {
  studentId?: string;
  requireAuth?: boolean;
  subject?: string;
  className?: string;
  chapterId?: string;
  topicId?: string;
  subtopicId?: string;
  topic?: string;
  language?: string;
  questionCount?: number;
  level?: string;
  format?: string;
  questionTypes?: string[];
  sourceModule?: string;
  requestId?: string;
  idempotencyKey?: string;
  promptVersion?: string;
}

export interface GlobalGenerationResult {
  ok: boolean;
  status: number;
  requestId: string;
  jobId?: string;
  jobStatus: GenerationJobState;
  stage: GenerationJobState;
  language: NormalizedLanguage;
  questions: RichBilingualQuestion[];
  entries: QuizConfigEntry[];
  quizId?: string;
  difficultyTier: number;
  poolExhausted: boolean;
  revisionAvailable: boolean;
  provider?: string;
  model?: string;
  promptVersion: string;
  retryCount: number;
  error?: string;
  errorCode?: GenerationErrorCode;
  retryAvailable?: boolean;
  englishAvailable?: boolean;
  fromCache?: boolean;
}

export interface GlobalEngineDeps {
  adapters?: AiProviderAdapter[];
  customTranslator?: (prompt: string) => Promise<string | null>;
  checkSubscriptionAndLimit?: (studentId: string, isNcert: boolean) => Promise<{ allowed: boolean; error?: string }>;
  recordUsage?: (studentId: string, isNcert: boolean) => Promise<void>;
  createJob?: (input: Record<string, unknown>) => Promise<string>;
  updateJob?: (jobId: string, patch: Record<string, unknown>) => Promise<void>;
  getProgression?: typeof getStudentProgression;
  selectDbQuestions?: typeof selectDbFirstQuestions;
  retrieveContext?: typeof retrieveTopicContext;
  persistQuestions?: typeof persistValidatedQuestionsToBank;
  recordExposure?: typeof recordStudentExposure;
  recordProgression?: typeof recordQuizProgression;
  persistQuiz?: (input: {
    quizCode: string;
    userId?: string | null;
    sourceModule: string;
    subject: string;
    topic?: string;
    questionCount: number;
    difficulty: string;
    language: string;
    generationJobId?: string;
    questions: QuizQuestion[];
  }) => Promise<{ id: string } | null>;
  logQualityMetric?: (data: Record<string, unknown>) => Promise<void>;
  streamDraftAndBank?: (opts: {
    questions: RichBilingualQuestion[];
    sourceModule: string;
    userId?: string;
    language: NormalizedLanguage;
    generationJobId?: string;
  }) => void;
  batchSize?: number;
  attemptTimeoutMs?: number;
  generationBudgetMs?: number;
}

const VALID_SUBJECTS = ["Biology", "Physics", "Chemistry", "Full NEET"] as const;
const VALID_LEVELS: QuizLevel[] = ["Easy", "Medium", "Hard", "Mixed"];

// Per-student in-flight deduplication and short-lived idempotency cache (strictly scoped by studentId)
const inflightRequests = new Map<string, Promise<GlobalGenerationResult>>();
const recentCompletedCache = new Map<
  string,
  { expiresAt: number; result: GlobalGenerationResult }
>();

export function clearGlobalEngineCachesForTests(): void {
  inflightRequests.clear();
  recentCompletedCache.clear();
}

export function isQuestionBilingualComplete(q: RichBilingualQuestion): boolean {
  const stemEn = (q.textEn || q.assertionEn || q.assertionText || "").trim();
  const stemHi = (q.textHi || q.assertionHi || "").trim();
  if (!stemEn || hasDevanagari(stemEn)) return false;
  if (!stemHi || !hasDevanagari(stemHi)) return false;

  const optsEn = q.optionsEn && q.optionsEn.length === 4 ? q.optionsEn : q.options || [];
  const optsHi = q.optionsHi || [];
  if (optsEn.length !== 4 || optsHi.length !== 4) return false;
  if (optsEn.some((o) => !o?.trim() || hasDevanagari(o))) return false;
  if (optsHi.some((o) => !o?.trim() || (!hasDevanagari(o) && !isLanguageNeutralOption(o)))) {
    return false;
  }

  return true;
}

function normText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 160);
}

function planBatches(entries: QuizConfigEntry[], batchSize: number) {
  const batches: { entry: QuizConfigEntry; part: number; parts: number }[] = [];
  for (const entry of entries) {
    const parts = Math.max(1, Math.ceil(entry.questionCount / batchSize));
    for (let part = 0; part < parts; part++) {
      const count = Math.min(batchSize, entry.questionCount - part * batchSize);
      if (count > 0) batches.push({ entry: { ...entry, questionCount: count }, part, parts });
    }
  }
  return batches;
}

function emitStructuredLog(payload: Record<string, unknown>) {
  // Never log secrets, API keys, tokens, or personal student PII
  const safe = { ...payload };
  delete safe.apiKey;
  delete safe.token;
  delete safe.password;
  console.info(JSON.stringify({ event: "topic_quiz_generation", ts: new Date().toISOString(), ...safe }));
}

function studentFriendlyError(code: GenerationErrorCode, language: NormalizedLanguage): string {
  switch (code) {
    case "AUTH_REQUIRED":
      return "Please sign in to generate a practice quiz.";
    case "INVALID_SUBJECT":
      return "Please select a valid subject (Biology, Physics, Chemistry, or Full NEET).";
    case "INVALID_LANGUAGE":
      return "Unsupported language selected. Supported languages are English (en) and Hindi (hi).";
    case "INVALID_TOPIC":
      return "The selected topic or chapter mapping is invalid. Please choose a valid topic.";
    case "DAILY_LIMIT_REACHED":
      return "Your daily free quiz limit has been reached. Subscribe for unlimited practice.";
    case "MISSING_HINDI_TRANSLATION":
      return "Hindi translation is being processed or temporarily unavailable. Please retry in a moment.";
    case "INSUFFICIENT_VERIFIED_QUESTIONS":
      return "The selected topic has insufficient verified questions right now. Try Revision Mode or another topic.";
    case "QUIZ_CREATION_FAILED":
    case "DB_SAVE_FAILED":
      return "Question generation could not be finalized. Please try again.";
    case "PROVIDER_TIMEOUT":
    case "QUOTA_EXHAUSTED":
    case "INVALID_API_KEY":
    case "MALFORMED_OUTPUT":
    case "EMPTY_GENERATION":
    case "INTERNAL_ERROR":
    default:
      return language === "hi"
        ? "Question generation is temporarily unavailable. Please try again."
        : "Question generation is temporarily unavailable. Please try again.";
  }
}

export async function executeGlobalGeneration(
  req: GlobalGenerationRequest,
  deps: GlobalEngineDeps = {}
): Promise<GlobalGenerationResult> {
  const startedAt = Date.now();
  const requestId = req.requestId?.trim() || crypto.randomUUID();
  const promptBundle = resolvePromptBundle(req.promptVersion);

  // 1. Validate language
  let language: NormalizedLanguage = "hi";
  if (req.language !== undefined && req.language !== null && String(req.language).trim() !== "") {
    const normalized = normalizePracticeLanguage(req.language);
    if (!normalized) {
      return {
        ok: false,
        status: 400,
        requestId,
        jobStatus: "FAILED",
        stage: "VALIDATING",
        language: "en",
        questions: [],
        entries: [],
        difficultyTier: 1,
        poolExhausted: false,
        revisionAvailable: false,
        promptVersion: promptBundle.promptVersion,
        retryCount: 0,
        error: studentFriendlyError("INVALID_LANGUAGE", "en"),
        errorCode: "INVALID_LANGUAGE",
        retryAvailable: false,
      };
    }
    language = normalized;
  }

  // 2. Authorization check
  if (req.requireAuth && !req.studentId) {
    return {
      ok: false,
      status: 401,
      requestId,
      jobStatus: "FAILED",
      stage: "VALIDATING",
      language,
      questions: [],
      entries: [],
      difficultyTier: 1,
      poolExhausted: false,
      revisionAvailable: false,
      promptVersion: promptBundle.promptVersion,
      retryCount: 0,
      error: studentFriendlyError("AUTH_REQUIRED", language),
      errorCode: "AUTH_REQUIRED",
      retryAvailable: false,
    };
  }

  // 3. Validate subject & topic
  const subject = req.subject?.trim();
  if (!subject || !VALID_SUBJECTS.includes(subject as (typeof VALID_SUBJECTS)[number])) {
    return {
      ok: false,
      status: 400,
      requestId,
      jobStatus: "FAILED",
      stage: "VALIDATING",
      language,
      questions: [],
      entries: [],
      difficultyTier: 1,
      poolExhausted: false,
      revisionAvailable: false,
      promptVersion: promptBundle.promptVersion,
      retryCount: 0,
      error: studentFriendlyError("INVALID_SUBJECT", language),
      errorCode: "INVALID_SUBJECT",
      retryAvailable: false,
    };
  }

  if (req.topicId && !req.topic?.trim()) {
    return {
      ok: false,
      status: 400,
      requestId,
      jobStatus: "FAILED",
      stage: "VALIDATING",
      language,
      questions: [],
      entries: [],
      difficultyTier: 1,
      poolExhausted: false,
      revisionAvailable: false,
      promptVersion: promptBundle.promptVersion,
      retryCount: 0,
      error: studentFriendlyError("INVALID_TOPIC", language),
      errorCode: "INVALID_TOPIC",
      retryAvailable: false,
    };
  }

  const topic = req.topic?.trim() || undefined;
  const level: QuizLevel = VALID_LEVELS.includes(req.level as QuizLevel)
    ? (req.level as QuizLevel)
    : "Mixed";
  const format =
    req.format && req.format in QUESTION_TYPE_LABELS ? (req.format as QuestionType) : undefined;
  const sourceModule =
    req.sourceModule ||
    (subject === "Full NEET" ? "NEET_QUIZ" : topic ? "TOPIC_WISE_QUIZ" : "NEET_QUIZ");
  const isNcertPractice =
    sourceModule === "NCERT_QUIZ" || sourceModule === "NCERT_PRACTICE";

  const asked = Number(req.questionCount);
  const requestedCount =
    Number.isFinite(asked) && asked > 0 ? Math.min(60, Math.round(asked)) : undefined;
  const entries = getEntriesForSubject(subject as "Biology" | "Physics" | "Chemistry" | "Full NEET", requestedCount);
  const totalRequested = entries.reduce((sum, e) => sum + e.questionCount, 0);

  // 4. Subscription & daily quota check
  if (req.studentId && deps.checkSubscriptionAndLimit) {
    const subCheck = await deps.checkSubscriptionAndLimit(req.studentId, isNcertPractice);
    if (!subCheck.allowed) {
      return {
        ok: false,
        status: 403,
        requestId,
        jobStatus: "FAILED",
        stage: "VALIDATING",
        language,
        questions: [],
        entries: [],
        difficultyTier: 1,
        poolExhausted: false,
        revisionAvailable: false,
        promptVersion: promptBundle.promptVersion,
        retryCount: 0,
        error: subCheck.error || studentFriendlyError("DAILY_LIMIT_REACHED", language),
        errorCode: "DAILY_LIMIT_REACHED",
        retryAvailable: false,
      };
    }
  }

  // 5. Per-student Idempotency & Concurrency Guard
  const studentScope = req.studentId || `anon:${requestId}`;
  const stableKey =
    req.idempotencyKey?.trim() ||
    crypto
      .createHash("sha256")
      .update(`${studentScope}|${sourceModule}|${subject}|${topic || ""}|${language}|${totalRequested}|${level}|${format || ""}`)
      .digest("hex")
      .slice(0, 24);
  const cacheKey = `${studentScope}::${stableKey}`;

  const cached = recentCompletedCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, fromCache: true };
  }

  const inflight = inflightRequests.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const runPromise = runCorePipeline({
    req,
    requestId,
    idempotencyKey: stableKey,
    subject,
    topic,
    language,
    level,
    format,
    sourceModule,
    isNcertPractice,
    entries,
    totalRequested,
    promptBundle,
    startedAt,
    deps,
  });

  inflightRequests.set(cacheKey, runPromise);
  try {
    const result = await runPromise;
    if (result.ok) {
      recentCompletedCache.set(cacheKey, {
        expiresAt: Date.now() + 30_000,
        result,
      });
    }
    return result;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}

async function runCorePipeline(ctx: {
  req: GlobalGenerationRequest;
  requestId: string;
  idempotencyKey: string;
  subject: string;
  topic?: string;
  language: NormalizedLanguage;
  level: QuizLevel;
  format?: QuestionType;
  sourceModule: string;
  isNcertPractice: boolean;
  entries: QuizConfigEntry[];
  totalRequested: number;
  promptBundle: ReturnType<typeof resolvePromptBundle>;
  startedAt: number;
  deps: GlobalEngineDeps;
}): Promise<GlobalGenerationResult> {
  const {
    req,
    requestId,
    idempotencyKey,
    subject,
    topic,
    language,
    level,
    format,
    sourceModule,
    isNcertPractice,
    entries,
    totalRequested,
    promptBundle,
    startedAt,
    deps,
  } = ctx;

  const batchSize = deps.batchSize ?? 5;
  const attemptTimeoutMs = deps.attemptTimeoutMs ?? 30_000;
  const generationBudgetMs = deps.generationBudgetMs ?? 55_000;

  let jobId: string | undefined;
  let currentStage: GenerationJobState = "QUEUED";
  let usedProvider: string | undefined;
  let usedModel: string | undefined;
  let totalRetries = 0;

  const safeUpdateJob = async (patch: Record<string, unknown>) => {
    if (!jobId || !deps.updateJob) return;
    await deps.updateJob(jobId, patch).catch(() => undefined);
  };

  if (deps.createJob && req.studentId) {
    try {
      jobId = await deps.createJob({
        userId: req.studentId,
        requestId,
        idempotencyKey,
        sourceModule,
        subject,
        chapter: req.chapterId,
        topic,
        language,
        requestedQuestionCount: totalRequested,
        promptVersion: promptBundle.promptVersion,
        systemPromptVersion: promptBundle.systemPromptVersion,
        translationPromptVersion: promptBundle.translationPromptVersion,
        schemaVersion: promptBundle.schemaVersion,
        status: "RETRIEVING",
      });
    } catch {
      // Non-fatal job init warning
    }
  }

  try {
    currentStage = "RETRIEVING";
    await safeUpdateJob({ status: "RETRIEVING" });

    const getProg = deps.getProgression ?? getStudentProgression;
    const selectDb = deps.selectDbQuestions ?? selectDbFirstQuestions;
    const getContext = deps.retrieveContext ?? retrieveTopicContext;
    const persistBank = deps.persistQuestions ?? persistValidatedQuestionsToBank;
    const recordExp = deps.recordExposure ?? recordStudentExposure;
    const recordProg = deps.recordProgression ?? recordQuizProgression;

    const questions: RichBilingualQuestion[] = [];
    const finalEntries: QuizConfigEntry[] = [];
    const aiQuestions: RichBilingualQuestion[] = [];
    let poolExhausted = false;
    let activeTier = 1;
    let dbRetrievedTotal = 0;
    let aiGeneratedTotal = 0;
    let bilingualValidatedTotal = 0;
    let englishOnlyPreservedCount = 0;
    let lastProviderFailureCode: GenerationErrorCode | undefined;

    for (const entry of entries) {
      const prog = await getProg(req.studentId, entry.subject, topic);
      // Enforce tough Tier 3 / Tier 4 only (Tier 1 & Tier 2 disabled)
      const effectiveTier: 3 | 4 =
        level === "Hard" || prog.currentTier >= 4 ? 4 : 3;
      activeTier = effectiveTier;
      const excludeIds = new Set<string>(prog.seenQuestionIds);

      // Step A: DB-first existing bilingual retrieval
      const dbSelected = await selectDb({
        subject: entry.subject,
        topic,
        language,
        targetTier: effectiveTier,
        need: entry.questionCount,
        excludeIds,
        format,
      }).catch(() => []);

      for (const q of dbSelected) {
        if (q.canonicalId) excludeIds.add(q.canonicalId);
      }

      const dbReady =
        language === "hi" ? dbSelected.filter(isQuestionBilingualComplete) : dbSelected;
      dbRetrievedTotal += dbReady.length;

      const needFromAi = Math.max(0, entry.questionCount - dbReady.length);
      let validatedFromAi: RichBilingualQuestion[] = [];

      if (needFromAi > 0) {
        currentStage = "GENERATING";
        await safeUpdateJob({ status: "GENERATING" });
        const genStart = Date.now();

        const topicContext: TopicContext = await getContext({
          subject: entry.subject,
          topic,
        }).catch(() => ({
          subject: entry.subject,
          topic,
          ncertExcerpts: [],
          pyqReferences: [],
          hasVerifiedPyq: false,
          matchedTopicNames: [],
        }));

        const aiBatches = planBatches([{ ...entry, questionCount: needFromAi }], batchSize);
        const batchOutcomes = await Promise.all(
          aiBatches.map(async ({ entry: subEntry, part, parts }) => {
            const spread =
              parts > 1
                ? `\nPart ${part + 1} of ${parts}: test distinct sub-concepts not covered in other parts.`
                : "";
            const prompt =
              buildAdvancedPracticePrompt({
                subject: subEntry.subject,
                count: subEntry.questionCount,
                topic,
                level,
                targetTier: effectiveTier,
                format,
                language,
                promptVersion: promptBundle.promptVersion,
                context: topicContext,
                seenConcepts: prog.seenConcepts,
              }) + spread;

            const failoverRes = await executeWithProviderFailover({
              prompt,
              systemInstruction: promptBundle.systemInstruction,
              requireJson: true,
              requireBilingual: language === "hi",
              timeoutMs: Math.min(attemptTimeoutMs, Math.max(15_000, generationBudgetMs - 13_000)),
              adapters: deps.adapters,
              maxRetriesPerAdapter: 1,
            });
            totalRetries += failoverRes.retryCount;

            if (!failoverRes.result) {
              if (failoverRes.lastErrorCategory === "INVALID_API_KEY") {
                lastProviderFailureCode = "INVALID_API_KEY";
              } else if (failoverRes.lastErrorCategory === "QUOTA_EXHAUSTED") {
                lastProviderFailureCode = "QUOTA_EXHAUSTED";
              } else if (failoverRes.lastErrorCategory === "PROVIDER_TIMEOUT") {
                lastProviderFailureCode = "PROVIDER_TIMEOUT";
              } else {
                lastProviderFailureCode = "EMPTY_GENERATION";
              }
              return [] as RichBilingualQuestion[];
            }

            usedProvider = failoverRes.result.provider;
            usedModel = failoverRes.result.model;

            const parsed = parseQuizJson(failoverRes.result.text);
            if (!parsed || parsed.length === 0) {
              lastProviderFailureCode = "MALFORMED_OUTPUT";
              return [] as RichBilingualQuestion[];
            }
            return parsed as RichBilingualQuestion[];
          })
        );

        const rawGenerated = batchOutcomes.flat();
        aiGeneratedTotal += rawGenerated.length;

        currentStage = language === "hi" ? "TRANSLATING" : "VERIFYING";
        await safeUpdateJob({ status: currentStage, provider: usedProvider, model: usedModel });

        const existingForDedup = dbReady.map((d) => ({
          text: d.textEn || d.text,
          options: d.options,
          semanticFingerprint: d.semanticFingerprint,
        }));

        let rejectedIncomplete = 0;
        let rejectedDuplicate = 0;
        let rejectedBilingual = 0;
        const rejectionReasons: string[] = [];
        const accepted: RichBilingualQuestion[] = [];
        const englishOnlyFallback: RichBilingualQuestion[] = [];

        for (const candidate of rawGenerated) {
          let outcome = validateRichQuestion(candidate, { requireBilingual: language === "hi" });

          // Targeted repair when Hindi/bilingual fields are incomplete
          if (
            language === "hi" &&
            !outcome.bilingualComplete &&
            Date.now() - startedAt < generationBudgetMs
          ) {
            const rep = await repairBilingualQuestion(outcome.question, {
              customTranslator: deps.customTranslator,
              timeoutMs: 8_000,
            });
            if (rep.repaired) {
              outcome = validateRichQuestion(rep.question, { requireBilingual: true });
            }
          }

          if (!outcome.bilingualComplete) {
            rejectedBilingual++;
            // Check if English version is valid so we can preserve it on partial failure
            const enCheck = validateRichQuestion(outcome.question, { requireBilingual: false });
            if (enCheck.valid) {
              englishOnlyFallback.push(enCheck.question);
            }
          }

          if (!outcome.valid) {
            if (outcome.incomplete) rejectedIncomplete++;
            rejectionReasons.push(...outcome.reasons.slice(0, 2));
            continue;
          }

          const dup = isSemanticDuplicate(outcome.question, [
            ...existingForDedup,
            ...accepted.map((a) => ({
              text: a.textEn || a.text,
              options: a.options,
              semanticFingerprint: a.semanticFingerprint,
            })),
          ]);
          if (dup.duplicate) {
            rejectedDuplicate++;
            if (dup.reason) rejectionReasons.push(dup.reason);
            continue;
          }

          accepted.push(outcome.question);
        }

        currentStage = "SAVING";
        await safeUpdateJob({ status: "SAVING" });

        // Preserve valid English-only questions if Hindi translation failed, so recovery needs no regeneration
        if (language === "hi" && accepted.length === 0 && englishOnlyFallback.length > 0) {
          englishOnlyPreservedCount += englishOnlyFallback.length;
          await persistBank(englishOnlyFallback.slice(0, needFromAi), "en").catch(() => []);
        }

        if (accepted.length > 0) {
          try {
            validatedFromAi = await persistBank(accepted.slice(0, needFromAi), language);
            bilingualValidatedTotal +=
              language === "hi"
                ? validatedFromAi.filter(isQuestionBilingualComplete).length
                : validatedFromAi.length;
            aiQuestions.push(...validatedFromAi);
          } catch {
            lastProviderFailureCode = "DB_SAVE_FAILED";
          }
        }

        if (deps.logQualityMetric) {
          const avgTier =
            validatedFromAi.length > 0
              ? validatedFromAi.reduce((s, q) => s + (q.difficultyTier ?? 1), 0) /
                validatedFromAi.length
              : prog.currentTier;
          deps
            .logQualityMetric({
              subject: entry.subject,
              topic: topic || null,
              promptVersion: promptBundle.promptVersion,
              provider: usedProvider || null,
              totalGenerated: rawGenerated.length,
              passedValidation: validatedFromAi.length,
              rejectedIncomplete,
              rejectedDuplicate,
              rejectedBilingual,
              avgDifficultyTier: avgTier,
              latencyMs: Date.now() - genStart,
              rejectionReasons: rejectionReasons.slice(0, 10),
            })
            .catch(() => undefined);
        }
      }

      const combined = [...dbReady, ...validatedFromAi]
        .filter((q) => (language === "hi" ? isQuestionBilingualComplete(q) : true))
        .slice(0, entry.questionCount);

      if (combined.length < entry.questionCount) {
        poolExhausted = true;
      }

      if (req.studentId && combined.length > 0) {
        await recordExp({
          userId: req.studentId,
          topicKey: prog.topicKey,
          questions: combined.map((q) => ({
            id: q.canonicalId || q.id,
            difficultyTier: q.difficultyTier,
          })),
        }).catch(() => undefined);
      }

      const prefix = entry.subject.charAt(0).toLowerCase();
      const set = combined.map((q, i) => ({
        ...q,
        id: q.canonicalId || q.id || `${prefix}${i + 1}`,
      }));
      questions.push(...set);
      if (set.length > 0) finalEntries.push({ ...entry, questionCount: set.length });
    }

    // Handle 0 usable questions (including partial Hindi failure where English was preserved)
    if (questions.length === 0) {
      const errorCode: GenerationErrorCode =
        language === "hi" && englishOnlyPreservedCount > 0
          ? "MISSING_HINDI_TRANSLATION"
          : lastProviderFailureCode || "INSUFFICIENT_VERIFIED_QUESTIONS";
      const jobState: GenerationJobState =
        englishOnlyPreservedCount > 0 ? "PARTIAL" : "FAILED";
      const failureStage: GenerationJobState =
        englishOnlyPreservedCount > 0 ? "TRANSLATING" : currentStage;

      await safeUpdateJob({
        status: jobState,
        errorCode,
        failureStage,
        retryCount: totalRetries,
        provider: usedProvider,
        model: usedModel,
        dbRetrievedCount: dbRetrievedTotal,
        aiGeneratedCount: aiGeneratedTotal,
        bilingualValidatedCount: bilingualValidatedTotal,
        durationMs: Date.now() - startedAt,
        errorDetails: studentFriendlyError(errorCode, language),
      });

      emitStructuredLog({
        requestId,
        jobId,
        studentRef: req.studentId ? crypto.createHash("sha256").update(req.studentId).digest("hex").slice(0, 12) : "anon",
        subject,
        topic,
        language,
        provider: usedProvider,
        model: usedModel,
        promptVersion: promptBundle.promptVersion,
        stage: failureStage,
        durationMs: Date.now() - startedAt,
        retryCount: totalRetries,
        errorCode,
        validationResult: jobState,
      });

      return {
        ok: false,
        status: 502,
        requestId,
        jobId,
        jobStatus: jobState,
        stage: failureStage,
        language,
        questions: [],
        entries: [],
        difficultyTier: activeTier,
        poolExhausted: true,
        revisionAvailable: true,
        provider: usedProvider,
        model: usedModel,
        promptVersion: promptBundle.promptVersion,
        retryCount: totalRetries,
        error: studentFriendlyError(errorCode, language),
        errorCode,
        retryAvailable: true,
        englishAvailable: englishOnlyPreservedCount > 0,
      };
    }

    // Persist PracticeQuiz BEFORE marking job COMPLETED (only for authenticated students,
    // since PracticeQuiz.userId is a required User foreign key in Prisma)
    let dbQuizId: string | undefined;
    if (deps.persistQuiz && req.studentId) {
      try {
        const quizCode = `QZ-${Math.floor(100000 + Math.random() * 900000)}`;
        const practiceQuiz = await deps.persistQuiz({
          quizCode,
          userId: req.studentId,
          sourceModule,
          subject,
          topic,
          questionCount: questions.length,
          difficulty: level,
          language,
          generationJobId: jobId,
          questions,
        });
        if (!practiceQuiz?.id) {
          throw new Error("PracticeQuiz persistence returned null");
        }
        dbQuizId = practiceQuiz.id;
      } catch {
        await safeUpdateJob({
          status: "FAILED",
          errorCode: "QUIZ_CREATION_FAILED",
          failureStage: "SAVING",
          retryCount: totalRetries,
          provider: usedProvider,
          model: usedModel,
          dbRetrievedCount: dbRetrievedTotal,
          aiGeneratedCount: aiGeneratedTotal,
          bilingualValidatedCount: bilingualValidatedTotal,
          durationMs: Date.now() - startedAt,
          errorDetails: "Questions generated but PracticeQuiz creation failed.",
        });

        return {
          ok: false,
          status: 500,
          requestId,
          jobId,
          jobStatus: "FAILED",
          stage: "SAVING",
          language,
          questions: [],
          entries: [],
          difficultyTier: activeTier,
          poolExhausted,
          revisionAvailable: false,
          provider: usedProvider,
          model: usedModel,
          promptVersion: promptBundle.promptVersion,
          retryCount: totalRetries,
          error: studentFriendlyError("QUIZ_CREATION_FAILED", language),
          errorCode: "QUIZ_CREATION_FAILED",
          retryAvailable: true,
        };
      }
    }

    if (req.studentId && deps.recordUsage) {
      await deps.recordUsage(req.studentId, isNcertPractice).catch(() => undefined);
    }

    if (req.studentId) {
      await recordProg({
        userId: req.studentId,
        subject,
        topic,
        targetTier: activeTier as 1 | 2 | 3 | 4,
      }).catch(() => undefined);
    }

    const finalJobStatus: GenerationJobState =
      questions.length < totalRequested ? "PARTIAL" : "COMPLETED";

    await safeUpdateJob({
      status: finalJobStatus,
      successfulQuestionCount: questions.length,
      failedQuestionCount: Math.max(0, totalRequested - questions.length),
      quizId: dbQuizId,
      retryCount: totalRetries,
      provider: usedProvider,
      model: usedModel,
      dbRetrievedCount: dbRetrievedTotal,
      aiGeneratedCount: aiGeneratedTotal,
      bilingualValidatedCount: bilingualValidatedTotal,
      durationMs: Date.now() - startedAt,
    });

    if (aiQuestions.length > 0 && deps.streamDraftAndBank) {
      deps.streamDraftAndBank({
        questions: aiQuestions,
        sourceModule,
        userId: req.studentId,
        language,
        generationJobId: jobId,
      });
    }

    emitStructuredLog({
      requestId,
      jobId,
      studentRef: req.studentId ? crypto.createHash("sha256").update(req.studentId).digest("hex").slice(0, 12) : "anon",
      subject,
      topic,
      language,
      provider: usedProvider,
      model: usedModel,
      promptVersion: promptBundle.promptVersion,
      stage: "COMPLETED",
      durationMs: Date.now() - startedAt,
      retryCount: totalRetries,
      validationResult: finalJobStatus,
    });

    return {
      ok: true,
      status: 200,
      requestId,
      jobId,
      jobStatus: finalJobStatus,
      stage: "COMPLETED",
      language,
      questions,
      entries: finalEntries,
      quizId: dbQuizId,
      difficultyTier: activeTier,
      poolExhausted,
      revisionAvailable: poolExhausted,
      provider: usedProvider,
      model: usedModel,
      promptVersion: promptBundle.promptVersion,
      retryCount: totalRetries,
    };
  } catch (err) {
    await safeUpdateJob({
      status: "FAILED",
      errorCode: "INTERNAL_ERROR",
      failureStage: currentStage,
      retryCount: totalRetries,
      durationMs: Date.now() - startedAt,
      errorDetails: err instanceof Error ? err.message.slice(0, 300) : "Internal error",
    });

    return {
      ok: false,
      status: 500,
      requestId,
      jobId,
      jobStatus: "FAILED",
      stage: currentStage,
      language,
      questions: [],
      entries: [],
      difficultyTier: 1,
      poolExhausted: false,
      revisionAvailable: false,
      promptVersion: promptBundle.promptVersion,
      retryCount: totalRetries,
      error: studentFriendlyError("INTERNAL_ERROR", language),
      errorCode: "INTERNAL_ERROR",
      retryAvailable: true,
    };
  }
}
