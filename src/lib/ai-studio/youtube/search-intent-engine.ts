import "server-only";
import { Prisma, ResearchCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseAiJson } from "@/lib/ai/latex-json";
import {
  YoutubeChannelKey,
  youtubeChannelConfigured,
} from "@/lib/youtube/channels";
import { studioProviderRouter } from "../router";
import { fetchChannelAnalyticsData } from "../analytics/youtube-analytics";
import {
  fetchEducationNewsRss,
  fetchYouTubeSearchSuggestions,
  searchYouTubeTrends,
} from "../research/sources";

export interface SearchIntentResult {
  topic: string;
  category: ResearchCategory;
  language: string;
  primaryIntents: Array<{ query: string; why: string; evidence?: string }>;
  questions: Array<{ question: string; evidence?: string }>;
  nextTopics: Array<{ topic: string; why: string }>;
  ownVideosToRecommend: Array<{ videoId: string; title: string; url: string; why: string }>;
  evidence: {
    sources: Array<{ title: string; url: string; sourceType: string }>;
    suggestions: string[];
    limitations: string[];
  };
  provider?: string;
  model?: string;
}

/**
 * §4 — Search Intent Analysis.
 * Uses only REAL fetched signals: public YouTube search suggestions (phrasing, not
 * volume), recent YouTube videos for the topic, education news, and — when YouTube
 * OAuth is configured — our OWN recent channel videos (so "recommend next" points at
 * our real uploads). Degrades gracefully and records which inputs were unavailable.
 */
export async function analyzeSearchIntent(params: {
  topic: string;
  category?: ResearchCategory;
  language?: string;
  projectId?: string;
  channelKey?: YoutubeChannelKey;
  userId: string;
  roleName?: string;
}): Promise<{ report: unknown; result: SearchIntentResult }> {
  const category = params.category ?? "NEET";
  const language = params.language || "hi";
  const channelKey: YoutubeChannelKey = params.channelKey ?? "MAIN";
  const limitations: string[] = [];

  // --- gather real evidence in parallel ---
  const ownVideosConfigured = youtubeChannelConfigured(channelKey);
  const [suggestions, ytTrends, news, ownAnalytics] = await Promise.all([
    fetchYouTubeSearchSuggestions(params.topic, language === "en" ? "en" : "hi", "IN"),
    searchYouTubeTrends(params.topic, 8),
    fetchEducationNewsRss(`${params.topic} NEET JEE NCERT`),
    ownVideosConfigured
      ? fetchChannelAnalyticsData(channelKey).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (suggestions.length === 0) limitations.push("YouTube search suggestions returned nothing.");
  if (ytTrends.length === 0) limitations.push("No recent YouTube videos fetched for this topic (API key/quota?).");
  if (!ownVideosConfigured) {
    limitations.push(
      `YouTube OAuth for the ${channelKey} channel is not configured, so 'recommend our own videos' is unavailable until you connect it.`
    );
  } else if (!ownAnalytics || ownAnalytics.videos.length === 0) {
    limitations.push("Connected channel returned no videos to recommend from.");
  }

  const sourcePool = [
    ...ytTrends.map((v) => ({ title: v.title, url: v.url, sourceType: v.sourceType })),
    ...news.map((n) => ({ title: n.title, url: n.url, sourceType: n.sourceType })),
  ];
  const numberedSources = sourcePool.slice(0, 24).map((s, idx) => ({ index: idx, ...s }));

  const ownVideos = (ownAnalytics?.videos ?? []).slice(0, 20).map((v) => ({
    videoId: v.videoId,
    title: v.title,
    url: v.url,
    views: v.views,
    format: v.format,
  }));

  const prompt = [
    `Analyze SEARCH INTENT for Atomic Pathshala (Indian NEET/JEE/Board EdTech) on topic "${params.topic}" (category ${category}, language ${language}).`,
    "Use ONLY the real signals below. These are phrasing/intent signals, NOT search volumes.",
    "",
    "REAL YOUTUBE SEARCH SUGGESTIONS (what students actually type):",
    JSON.stringify(suggestions),
    "",
    "REAL RECENT SOURCES (numbered):",
    JSON.stringify(numberedSources),
    "",
    "OUR OWN CHANNEL VIDEOS (recommend next ONLY from this list; empty if channel not connected):",
    JSON.stringify(ownVideos),
    "",
    "STRICT RULES:",
    "1. Never invent search volumes, view counts, or ranking data. Never claim to know YouTube's algorithm.",
    "2. `ownVideosToRecommend` MUST use only videoId/title/url from OUR OWN list above (empty array if none).",
    "3. Cite evidence by referencing a suggestion string or a source title where possible.",
    "4. Be honest when a signal is thin.",
    "",
    "Return strict JSON:",
    "{",
    '  "primaryIntents": Array<{ "query": string, "why": string, "evidence": string }>,',
    '  "questions": Array<{ "question": string, "evidence": string }>,',
    '  "nextTopics": Array<{ "topic": string, "why": string }>,',
    '  "ownVideosToRecommend": Array<{ "videoId": string, "title": string, "url": string, "why": string }>',
    "}",
  ].join("\n");

  const aiRes = await studioProviderRouter.generateText({
    prompt,
    systemPrompt:
      "You are a cautious EdTech search-intent analyst. Synthesize only from provided real signals. Output strict valid JSON.",
    taskType: "RESEARCH",
    responseFormat: "json",
    feature: "SEARCH_INTENT",
    userId: params.userId,
    roleName: params.roleName,
    projectId: params.projectId,
  });

  const parsed = (parseAiJson(aiRes.text) as Record<string, unknown> | null) || {};
  const validOwnIds = new Set(ownVideos.map((v) => v.videoId));
  const ownVideosToRecommend = (Array.isArray(parsed.ownVideosToRecommend)
    ? (parsed.ownVideosToRecommend as SearchIntentResult["ownVideosToRecommend"])
    : []
  ).filter((v) => v && validOwnIds.has(v.videoId));

  const result: SearchIntentResult = {
    topic: params.topic,
    category,
    language,
    primaryIntents: Array.isArray(parsed.primaryIntents)
      ? (parsed.primaryIntents as SearchIntentResult["primaryIntents"])
      : [],
    questions: Array.isArray(parsed.questions)
      ? (parsed.questions as SearchIntentResult["questions"])
      : [],
    nextTopics: Array.isArray(parsed.nextTopics)
      ? (parsed.nextTopics as SearchIntentResult["nextTopics"])
      : [],
    ownVideosToRecommend,
    evidence: { sources: numberedSources, suggestions, limitations },
    provider: aiRes.provider,
    model: aiRes.model,
  };

  const report = await prisma.searchIntentReport.create({
    data: {
      projectId: params.projectId ?? null,
      topic: result.topic,
      category,
      language,
      primaryIntents: result.primaryIntents as unknown as Prisma.InputJsonValue,
      questions: result.questions as unknown as Prisma.InputJsonValue,
      nextTopics: result.nextTopics as unknown as Prisma.InputJsonValue,
      ownVideosToRecommend: result.ownVideosToRecommend as unknown as Prisma.InputJsonValue,
      evidenceJson: result.evidence as unknown as Prisma.InputJsonValue,
      providerUsed: aiRes.provider,
      modelUsed: aiRes.model,
      createdById: params.userId,
    },
  });

  return { report, result };
}
