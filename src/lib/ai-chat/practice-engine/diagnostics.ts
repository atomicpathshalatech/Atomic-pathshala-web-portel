import { prisma } from "@/lib/db";
import { listPromptVersions } from "./prompt-registry";

export interface DiagnosticsFilter {
  date?: string; // YYYY-MM-DD
  subject?: string;
  chapter?: string;
  topic?: string;
  provider?: string;
  model?: string;
  promptVersion?: string;
  errorCategory?: string;
}

export interface TopicGenerationDiagnostics {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  partialRequests: number;
  englishOnlyResponses: number;
  bilingualResponses: number;
  hindiTranslationFailures: number;
  quizCreationFailures: number;
  averageDurationMs: number;
  totalRetries: number;
  providerBreakdown: Array<{ provider: string; total: number; failed: number; failureRatePct: number }>;
  modelBreakdown: Array<{ model: string; total: number; failed: number; failureRatePct: number }>;
  subjectBreakdown: Array<{ subject: string; total: number; failed: number; failureRatePct: number }>;
  topicBreakdown: Array<{ topic: string; total: number; failed: number; failureRatePct: number }>;
  recentJobs: Array<{
    id: string;
    subject: string;
    topic: string | null;
    language: string | null;
    status: string;
    provider: string | null;
    model: string | null;
    promptVersion: string | null;
    errorCode: string | null;
    failureStage: string | null;
    durationMs: number | null;
    retryCount: number;
    createdAt: string;
  }>;
  promptVersions: ReturnType<typeof listPromptVersions>;
}

export async function getTopicGenerationDiagnostics(
  filters: DiagnosticsFilter = {}
): Promise<TopicGenerationDiagnostics> {
  const where: Record<string, unknown> = {};

  if (filters.date) {
    const start = new Date(`${filters.date}T00:00:00.000Z`);
    if (!Number.isNaN(start.getTime())) {
      const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
      where.createdAt = { gte: start, lt: end };
    }
  }
  if (filters.subject) where.subject = { contains: filters.subject, mode: "insensitive" };
  if (filters.chapter) where.chapter = { contains: filters.chapter, mode: "insensitive" };
  if (filters.topic) where.topic = { contains: filters.topic, mode: "insensitive" };
  if (filters.provider) where.provider = filters.provider;
  if (filters.model) where.model = filters.model;
  if (filters.promptVersion) where.promptVersion = filters.promptVersion;
  if (filters.errorCategory) where.errorCode = filters.errorCategory;

  let jobs: Array<Record<string, unknown>> = [];
  try {
    jobs = (await prisma.generationJob.findMany({
      where: where as never,
      orderBy: { createdAt: "desc" },
      take: 300,
    })) as unknown as Array<Record<string, unknown>>;
  } catch {
    jobs = [];
  }

  let successfulRequests = 0;
  let failedRequests = 0;
  let partialRequests = 0;
  let englishOnlyResponses = 0;
  let bilingualResponses = 0;
  let hindiTranslationFailures = 0;
  let quizCreationFailures = 0;
  let durationSum = 0;
  let durationCount = 0;
  let totalRetries = 0;

  const byProvider = new Map<string, { total: number; failed: number }>();
  const byModel = new Map<string, { total: number; failed: number }>();
  const bySubject = new Map<string, { total: number; failed: number }>();
  const byTopic = new Map<string, { total: number; failed: number }>();

  for (const j of jobs) {
    const status = String(j.status || "");
    const isFail = status === "FAILED" || status === "PARTIAL";
    if (status === "COMPLETED") successfulRequests++;
    else if (status === "FAILED") failedRequests++;
    else if (status === "PARTIAL") partialRequests++;

    const lang = String(j.language || "");
    if (lang === "en" || lang === "english") englishOnlyResponses++;
    else if (lang === "hi" || lang === "hindi") bilingualResponses++;

    const errCode = String(j.errorCode || "");
    if (errCode === "MISSING_HINDI_TRANSLATION") hindiTranslationFailures++;
    if (errCode === "QUIZ_CREATION_FAILED") quizCreationFailures++;

    if (typeof j.durationMs === "number" && j.durationMs > 0) {
      durationSum += j.durationMs;
      durationCount++;
    }
    if (typeof j.retryCount === "number") {
      totalRetries += j.retryCount;
    }

    const prov = String(j.provider || "UNRECORDED");
    const pRec = byProvider.get(prov) ?? { total: 0, failed: 0 };
    pRec.total++;
    if (isFail) pRec.failed++;
    byProvider.set(prov, pRec);

    const mod = String(j.model || "UNRECORDED");
    const mRec = byModel.get(mod) ?? { total: 0, failed: 0 };
    mRec.total++;
    if (isFail) mRec.failed++;
    byModel.set(mod, mRec);

    const subj = String(j.subject || "Unknown");
    const sRec = bySubject.get(subj) ?? { total: 0, failed: 0 };
    sRec.total++;
    if (isFail) sRec.failed++;
    bySubject.set(subj, sRec);

    if (j.topic) {
      const top = String(j.topic);
      const tRec = byTopic.get(top) ?? { total: 0, failed: 0 };
      tRec.total++;
      if (isFail) tRec.failed++;
      byTopic.set(top, tRec);
    }
  }

  const toBreakdown = <K extends string>(
    map: Map<string, { total: number; failed: number }>,
    keyName: K
  ) =>
    Array.from(map.entries()).map(([k, v]) => ({
      [keyName]: k,
      total: v.total,
      failed: v.failed,
      failureRatePct: v.total > 0 ? Math.round((v.failed / v.total) * 100) : 0,
    })) as Array<Record<K, string> & { total: number; failed: number; failureRatePct: number }>;

  return {
    totalRequests: jobs.length,
    successfulRequests,
    failedRequests,
    partialRequests,
    englishOnlyResponses,
    bilingualResponses,
    hindiTranslationFailures,
    quizCreationFailures,
    averageDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
    totalRetries,
    providerBreakdown: toBreakdown(byProvider, "provider"),
    modelBreakdown: toBreakdown(byModel, "model"),
    subjectBreakdown: toBreakdown(bySubject, "subject"),
    topicBreakdown: toBreakdown(byTopic, "topic").slice(0, 20),
    recentJobs: jobs.slice(0, 25).map((j) => ({
      id: String(j.id),
      subject: String(j.subject || ""),
      topic: j.topic ? String(j.topic) : null,
      language: j.language ? String(j.language) : null,
      status: String(j.status || ""),
      provider: j.provider ? String(j.provider) : null,
      model: j.model ? String(j.model) : null,
      promptVersion: j.promptVersion ? String(j.promptVersion) : null,
      errorCode: j.errorCode ? String(j.errorCode) : null,
      failureStage: j.failureStage ? String(j.failureStage) : null,
      durationMs: typeof j.durationMs === "number" ? j.durationMs : null,
      retryCount: typeof j.retryCount === "number" ? j.retryCount : 0,
      createdAt: j.createdAt instanceof Date ? j.createdAt.toISOString() : String(j.createdAt || ""),
    })),
    promptVersions: listPromptVersions(),
  };
}
