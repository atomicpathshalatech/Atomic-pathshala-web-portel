import "server-only";
import { Prisma, ResearchCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseAiJson } from "@/lib/ai/latex-json";
import { studioProviderRouter } from "../router";
import {
  fetchEducationNewsRss,
  fetchYouTubeSearchSuggestions,
  searchYouTubeTrends,
} from "../research/sources";

export const SUPPORTED_REGIONS = [
  { key: "INDIA", label: "India (national)" },
  { key: "UP", label: "Uttar Pradesh" },
  { key: "BIHAR", label: "Bihar" },
  { key: "RAJASTHAN", label: "Rajasthan" },
  { key: "MP", label: "Madhya Pradesh" },
  { key: "MAHARASHTRA", label: "Maharashtra" },
] as const;

const REGION_HINT: Record<string, string> = {
  INDIA: "India",
  UP: "Uttar Pradesh (Hindi belt, NEET/JEE heavy)",
  BIHAR: "Bihar (Hindi belt, high NEET/JEE aspirant density)",
  RAJASTHAN: "Rajasthan (Kota coaching hub)",
  MP: "Madhya Pradesh (Hindi belt)",
  MAHARASHTRA: "Maharashtra (Marathi + English + Hindi)",
};

export interface RegionalInsightResult {
  region: string;
  category: ResearchCategory;
  languagePreferences: Array<{ label: string; note: string; classification: "OBSERVED" | "ESTIMATE" | "SUGGESTION" }>;
  searchPhrases: Array<{ phrase: string; classification: "OBSERVED" | "ESTIMATE" | "SUGGESTION"; evidence?: string }>;
  contentGaps: Array<{ gap: string; classification: "OBSERVED" | "ESTIMATE" | "SUGGESTION" }>;
  observedVsEstimate: { observed: string[]; estimate: string[]; suggestion: string[] };
  evidence: {
    sources: Array<{ title: string; url: string; sourceType: string }>;
    suggestions: string[];
    limitations: string[];
  };
  provider?: string;
  model?: string;
}

/**
 * §2 — Regional Search Intelligence.
 * We do NOT have access to private/region-level search-volume data. We only use
 * public YouTube suggestions + recent regional videos + education news, and we force
 * the model to tag EVERY claim as OBSERVED (seen in the fetched evidence), ESTIMATE
 * (reasoned inference) or SUGGESTION (our recommendation).
 */
export async function analyzeRegionalIntelligence(params: {
  region: string;
  category?: ResearchCategory;
  language?: string;
  userId: string;
  roleName?: string;
}): Promise<{ report: unknown; result: RegionalInsightResult }> {
  const category = params.category ?? "NEET";
  const regionHint = REGION_HINT[params.region] ?? params.region;
  const limitations: string[] = [
    "No access to private or region-level YouTube/Google search-volume data. Regional read is inferred from public suggestions, recent videos and news only.",
  ];

  const baseQuery = `${category} ${params.region === "INDIA" ? "India" : regionHint} chemistry physics biology`;
  const [suggHi, suggEn, trends, news] = await Promise.all([
    fetchYouTubeSearchSuggestions(`${category} ${regionHint}`, "hi", "IN"),
    fetchYouTubeSearchSuggestions(`${category} ${regionHint}`, "en", "IN"),
    searchYouTubeTrends(baseQuery, 8),
    fetchEducationNewsRss(`${category} ${params.region === "INDIA" ? "India" : regionHint} exam`),
  ]);

  const suggestions = Array.from(new Set([...suggHi, ...suggEn])).slice(0, 30);
  if (suggestions.length === 0) limitations.push("YouTube search suggestions returned nothing for this region.");
  if (trends.length === 0) limitations.push("No recent YouTube videos fetched (API key/quota?).");

  const numberedSources = [
    ...trends.map((v) => ({ title: v.title, url: v.url, sourceType: v.sourceType })),
    ...news.map((n) => ({ title: n.title, url: n.url, sourceType: n.sourceType })),
  ]
    .slice(0, 24)
    .map((s, idx) => ({ index: idx, ...s }));

  const prompt = [
    `Analyze REGIONAL audience opportunities for Atomic Pathshala in ${regionHint} (category ${category}).`,
    "Use ONLY the real signals below. You do NOT have search-volume data.",
    "",
    "REAL YOUTUBE SEARCH SUGGESTIONS (Hindi + English):",
    JSON.stringify(suggestions),
    "",
    "REAL RECENT SOURCES (numbered):",
    JSON.stringify(numberedSources),
    "",
    "STRICT RULES:",
    "1. Tag EVERY item with classification: OBSERVED (directly supported by the evidence above), ESTIMATE (reasoned inference), or SUGGESTION (your recommendation).",
    "2. Never invent search volumes, rankings, demographics or percentages.",
    "3. Prefer OBSERVED items grounded in the suggestions/sources; be explicit when something is only an ESTIMATE.",
    "",
    "Return strict JSON:",
    "{",
    '  "languagePreferences": Array<{ "label": string, "note": string, "classification": "OBSERVED"|"ESTIMATE"|"SUGGESTION" }>,',
    '  "searchPhrases": Array<{ "phrase": string, "classification": "OBSERVED"|"ESTIMATE"|"SUGGESTION", "evidence": string }>,',
    '  "contentGaps": Array<{ "gap": string, "classification": "OBSERVED"|"ESTIMATE"|"SUGGESTION" }>',
    "}",
  ].join("\n");

  const aiRes = await studioProviderRouter.generateText({
    prompt,
    systemPrompt:
      "You are a cautious regional EdTech audience analyst. Classify every claim honestly. Output strict valid JSON.",
    taskType: "RESEARCH",
    responseFormat: "json",
    feature: "REGIONAL_INTELLIGENCE",
    userId: params.userId,
    roleName: params.roleName,
  });

  const parsed = (parseAiJson(aiRes.text) as Record<string, unknown> | null) || {};
  const languagePreferences = Array.isArray(parsed.languagePreferences)
    ? (parsed.languagePreferences as RegionalInsightResult["languagePreferences"])
    : [];
  const searchPhrases = Array.isArray(parsed.searchPhrases)
    ? (parsed.searchPhrases as RegionalInsightResult["searchPhrases"])
    : [];
  const contentGaps = Array.isArray(parsed.contentGaps)
    ? (parsed.contentGaps as RegionalInsightResult["contentGaps"])
    : [];

  const bucket = (c?: string) => (c === "OBSERVED" || c === "ESTIMATE" || c === "SUGGESTION" ? c : "ESTIMATE");
  const observedVsEstimate = { observed: [] as string[], estimate: [] as string[], suggestion: [] as string[] };
  for (const p of searchPhrases) {
    const k = bucket(p.classification);
    (k === "OBSERVED" ? observedVsEstimate.observed : k === "ESTIMATE" ? observedVsEstimate.estimate : observedVsEstimate.suggestion).push(p.phrase);
  }

  const result: RegionalInsightResult = {
    region: params.region,
    category,
    languagePreferences,
    searchPhrases,
    contentGaps,
    observedVsEstimate,
    evidence: { sources: numberedSources, suggestions, limitations },
    provider: aiRes.provider,
    model: aiRes.model,
  };

  const report = await prisma.regionalInsightReport.create({
    data: {
      region: params.region,
      category,
      languagePreferences: result.languagePreferences as unknown as Prisma.InputJsonValue,
      searchPhrases: result.searchPhrases as unknown as Prisma.InputJsonValue,
      contentGaps: result.contentGaps as unknown as Prisma.InputJsonValue,
      observedVsEstimate: result.observedVsEstimate as unknown as Prisma.InputJsonValue,
      evidenceJson: result.evidence as unknown as Prisma.InputJsonValue,
      providerUsed: aiRes.provider,
      modelUsed: aiRes.model,
      createdById: params.userId,
    },
  });

  return { report, result };
}
