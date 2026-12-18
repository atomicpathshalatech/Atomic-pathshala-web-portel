import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { studioProviderRouter } from "@/lib/ai-studio/router";
import { parseAiJson } from "@/lib/ai/latex-json";
import { fetchYouTubeSearchSuggestions } from "@/lib/ai-studio/research/sources";
import { generateThumbnailConcepts } from "@/lib/ai-studio/thumbnail/engine";
import { analyzeImageAndThumbnail } from "@/lib/ai-studio/authenticity/image-engine";
import type { YoutubeChannelKey } from "@/lib/youtube/channels";
import { importYoutubeVideo, type ImportedVideo } from "./import";
import { buildTranscript, type TranscriptSegment } from "./transcription";

/**
 * §10 — assemble ONE Post-Live Optimization Report from an imported video.
 * Analysis + recommendations only. Chapter and clip timestamps are anchored to
 * the real transcript and clamped to the video duration — never invented. Nothing
 * here writes to any YouTube channel.
 */

const DESC_PROMPT_TRANSCRIPT_BUDGET = 14000;

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
    : `${m}:${String(ss).padStart(2, "0")}`;
}

function transcriptToPromptText(segments: TranscriptSegment[], budget = DESC_PROMPT_TRANSCRIPT_BUDGET): string {
  const lines: string[] = [];
  let used = 0;
  for (const s of segments) {
    const line = `[${fmt(s.startSec)}] ${s.text}`;
    if (used + line.length > budget) {
      lines.push("… (transcript truncated for length)");
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
}

async function gen(params: {
  prompt: string;
  systemPrompt: string;
  taskType: Parameters<typeof studioProviderRouter.generateText>[0]["taskType"];
  feature: string;
  userId: string;
  roleName?: string;
  reportId: string;
}) {
  return studioProviderRouter.generateText({
    prompt: params.prompt,
    systemPrompt: params.systemPrompt,
    taskType: params.taskType,
    responseFormat: "json",
    feature: params.feature,
    userId: params.userId,
    roleName: params.roleName,
    projectId: params.reportId,
  });
}

// ---------------------------------------------------------------------------
// §3 — chapters from real topic transitions in the transcript.
// ---------------------------------------------------------------------------
export interface ChapterItem {
  startSec: number;
  timestamp: string;
  title: string;
  topic: string;
  subtopics: string[];
  keywords: string[];
  confidence: number; // 0..100
  needsReview: boolean;
}

async function generateChapters(
  segments: TranscriptSegment[],
  durationSec: number | null,
  videoTitle: string,
  reportId: string,
  userId: string,
  roleName?: string
): Promise<{ chapters: ChapterItem[]; provider: string; model: string } | null> {
  if (!segments.length) return null;
  const prompt = [
    `Video title: ${videoTitle}`,
    durationSec ? `Video duration: ${durationSec}s (${fmt(durationSec)}).` : "",
    "",
    "Below is a timestamped transcript. Identify the REAL topic transitions and produce YouTube chapters.",
    "RULES:",
    "- Use ONLY start times that appear in or fall inside the transcript timeline. Never invent a timestamp.",
    "- The first chapter MUST start at 0.",
    "- confidence (0-100) = how sure you are the boundary is a real topic change; set needsReview=true when below 60 or the audio is unclear.",
    "- 6-15 chapters for a long lecture; fewer for a short video.",
    "",
    "TRANSCRIPT:",
    transcriptToPromptText(segments),
    "",
    'Return STRICT JSON: { "chapters": [ { "startSec": number, "title": string, "topic": string, "subtopics": string[], "keywords": string[], "confidence": number, "needsReview": boolean } ] }',
  ]
    .filter(Boolean)
    .join("\n");

  const res = await gen({
    prompt,
    systemPrompt: "You are a YouTube chapter editor for educational lectures. Anchor every timestamp to the transcript. Output strict JSON.",
    taskType: "SUMMARIZATION",
    feature: "POSTLIVE_CHAPTERS",
    userId,
    roleName,
    reportId,
  });

  const parsed = parseAiJson(res.text) as { chapters?: Array<Record<string, unknown>> } | null;
  const lastSeg = segments[segments.length - 1];
  const maxTime = durationSec ?? (lastSeg ? lastSeg.endSec : 0);
  const chapters: ChapterItem[] = (Array.isArray(parsed?.chapters) ? parsed!.chapters! : [])
    .map((c) => {
      const startSec = Math.max(0, Math.min(Number(c.startSec) || 0, maxTime));
      const confidence = Math.max(0, Math.min(Number(c.confidence) || 0, 100));
      return {
        startSec: Math.round(startSec),
        timestamp: fmt(startSec),
        title: String(c.title ?? "").trim() || "Untitled chapter",
        topic: String(c.topic ?? "").trim(),
        subtopics: Array.isArray(c.subtopics) ? (c.subtopics as unknown[]).map(String) : [],
        keywords: Array.isArray(c.keywords) ? (c.keywords as unknown[]).map(String) : [],
        confidence,
        needsReview: Boolean(c.needsReview) || confidence < 60,
      };
    })
    .sort((a, b) => a.startSec - b.startSec);
  const first = chapters[0];
  if (first && first.startSec !== 0) {
    chapters[0] = { ...first, startSec: 0, timestamp: "0:00" };
  }
  return { chapters, provider: res.provider, model: res.model };
}

// ---------------------------------------------------------------------------
// §4 + §6 — description + tags intelligence (grounded in real search suggestions).
// ---------------------------------------------------------------------------
async function generateDescriptionAndTags(params: {
  videoTitle: string;
  transcriptText: string;
  chapters: ChapterItem[];
  reportId: string;
  userId: string;
  roleName?: string;
}): Promise<{
  description: string;
  tagsIntelligence: Record<string, unknown>;
  provider: string;
  model: string;
} | null> {
  const suggestions = await fetchYouTubeSearchSuggestions(params.videoTitle, "hi", "IN").catch(() => [] as string[]);
  const chaptersBlock = params.chapters.map((c) => `${c.timestamp} ${c.title}`).join("\n");
  const prompt = [
    `Video title: ${params.videoTitle}`,
    "",
    "Write an optimized YouTube description AND a tags-intelligence set for this already-published lecture.",
    "DESCRIPTION must contain: a 1-2 line intro, a short lecture summary, 'Topics covered', the chapters block (use the timestamps given, unchanged), relevant keywords woven naturally, a related-playlist line, a CTA, official Atomic Pathshala links placeholder, and 3-5 hashtags.",
    "RULES: Do NOT keyword-stuff. Do NOT invent search volumes or promise reach. Regional/question-based items are ESTIMATES of how students phrase searches, not measured data.",
    suggestions.length
      ? `\nREAL YOUTUBE SEARCH SUGGESTIONS (actual phrasing, NOT volumes):\n${JSON.stringify(suggestions)}`
      : "",
    chaptersBlock ? `\nCHAPTERS:\n${chaptersBlock}` : "",
    `\nTRANSCRIPT (excerpt):\n${params.transcriptText.slice(0, 8000)}`,
    "",
    "Return STRICT JSON:",
    "{",
    '  "description": string,',
    '  "tagsIntelligence": {',
    '    "primary": string[], "secondary": string[], "longTail": string[],',
    '    "relatedQueries": string[], "regional": string[], "questionBased": string[],',
    '    "note": string',
    "  }",
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await gen({
    prompt,
    systemPrompt: "You are a YouTube SEO strategist for Indian EdTech. Honest, no stuffing, no invented metrics. Output strict JSON.",
    taskType: "SEO",
    feature: "POSTLIVE_DESCRIPTION",
    userId: params.userId,
    roleName: params.roleName,
    reportId: params.reportId,
  });
  const parsed = parseAiJson(res.text) as { description?: string; tagsIntelligence?: Record<string, unknown> } | null;
  if (!parsed) return null;
  const ti = parsed.tagsIntelligence ?? {};
  return {
    description: String(parsed.description ?? ""),
    tagsIntelligence: {
      primary: Array.isArray(ti.primary) ? ti.primary : [],
      secondary: Array.isArray(ti.secondary) ? ti.secondary : [],
      longTail: Array.isArray(ti.longTail) ? ti.longTail : [],
      relatedQueries: Array.isArray(ti.relatedQueries) ? ti.relatedQueries : [],
      regional: Array.isArray(ti.regional) ? ti.regional : [],
      questionBased: Array.isArray(ti.questionBased) ? ti.questionBased : [],
      note: typeof ti.note === "string" ? ti.note : "Regional and question-based items are estimates of search phrasing, not measured volumes.",
    },
    provider: res.provider,
    model: res.model,
  };
}

// ---------------------------------------------------------------------------
// §9 — repurposing clips with real source timestamps.
// ---------------------------------------------------------------------------
export interface RepurposeClip {
  type: string;
  startSec: number;
  endSec: number;
  timestamp: string;
  title: string;
  why: string;
  confidence: number;
}

async function generateRepurposeClips(params: {
  videoTitle: string;
  segments: TranscriptSegment[];
  durationSec: number | null;
  reportId: string;
  userId: string;
  roleName?: string;
}): Promise<RepurposeClip[] | null> {
  if (!params.segments.length) return null;
  const lastSeg = params.segments[params.segments.length - 1];
  const maxTime = params.durationSec ?? (lastSeg ? lastSeg.endSec : 0);
  const prompt = [
    `Video title: ${params.videoTitle}`,
    "From this timestamped transcript, propose high-value short clips to repurpose.",
    "Types to consider: Shorts, Reel, Concept clip, Motivational clip, Revision clip, Quiz clip.",
    "RULES: startSec/endSec MUST come from the transcript timeline (a real moment). Clips 15-90s. Never invent a moment that is not in the transcript.",
    "",
    "TRANSCRIPT:",
    transcriptToPromptText(params.segments),
    "",
    'Return STRICT JSON: { "clips": [ { "type": string, "startSec": number, "endSec": number, "title": string, "why": string, "confidence": number } ] }',
  ].join("\n");

  const res = await gen({
    prompt,
    systemPrompt: "You find genuinely reusable moments in educational lectures. Anchor every clip to real transcript times. Output strict JSON.",
    taskType: "SUMMARIZATION",
    feature: "POSTLIVE_CLIPS",
    userId: params.userId,
    roleName: params.roleName,
    reportId: params.reportId,
  });
  const parsed = parseAiJson(res.text) as { clips?: Array<Record<string, unknown>> } | null;
  return (Array.isArray(parsed?.clips) ? parsed!.clips! : [])
    .map((c) => {
      const startSec = Math.max(0, Math.min(Number(c.startSec) || 0, maxTime));
      const endSec = Math.max(startSec + 1, Math.min(Number(c.endSec) || startSec, maxTime));
      return {
        type: String(c.type ?? "Clip"),
        startSec: Math.round(startSec),
        endSec: Math.round(endSec),
        timestamp: `${fmt(startSec)} – ${fmt(endSec)}`,
        title: String(c.title ?? "").trim() || "Clip",
        why: String(c.why ?? "").trim(),
        confidence: Math.max(0, Math.min(Number(c.confidence) || 0, 100)),
      };
    })
    .filter((c) => c.endSec > c.startSec);
}

// ---------------------------------------------------------------------------
// §5 — playlist recommendation from the saved library (own channel only).
// ---------------------------------------------------------------------------
async function recommendPlaylist(params: {
  channelKey: YoutubeChannelKey | null;
  videoTitle: string;
  topicText: string;
  reportId: string;
  userId: string;
  roleName?: string;
}): Promise<Record<string, unknown> | null> {
  if (!params.channelKey) return null;
  const library = await prisma.youtubePlaylistRef.findMany({
    where: { channelKey: params.channelKey },
    orderBy: { title: "asc" },
    take: 100,
  });
  if (!library.length) {
    return { note: "No playlists synced for this channel yet — sync the Playlist Library first." };
  }
  const prompt = [
    `Video title: ${params.videoTitle}`,
    `Topic summary: ${params.topicText.slice(0, 1200)}`,
    "",
    "Pick the single best playlist for this video from this channel's own playlists:",
    JSON.stringify(library.map((p) => ({ playlistId: p.playlistId, title: p.title }))),
    "",
    'Return STRICT JSON: { "playlistId": string, "reason": string }. Only choose a playlistId from the list above.',
  ].join("\n");
  const res = await gen({
    prompt,
    systemPrompt: "You match a lecture to the most relevant existing playlist. Output strict JSON.",
    taskType: "CONTENT_PLANNING",
    feature: "POSTLIVE_PLAYLIST",
    userId: params.userId,
    roleName: params.roleName,
    reportId: params.reportId,
  });
  const parsed = parseAiJson(res.text) as { playlistId?: string; reason?: string } | null;
  const chosen = library.find((p) => p.playlistId === parsed?.playlistId);
  if (!chosen) return { note: "Could not confidently match a playlist.", candidates: library.map((p) => p.title) };
  return {
    playlistId: chosen.playlistId,
    title: chosen.title,
    channelKey: params.channelKey,
    belongsToChannel: true, // synced from this channel's own playlists.list
    reason: String(parsed?.reason ?? "").trim(),
  };
}

// ---------------------------------------------------------------------------
// §7 — thumbnail review (existing) + improved concepts.
// ---------------------------------------------------------------------------
async function reviewThumbnail(params: {
  thumbnails: Record<string, { url: string }>;
  videoTitle: string;
  userId: string;
  roleName?: string;
}): Promise<Record<string, unknown> | null> {
  const url =
    params.thumbnails?.maxres?.url ||
    params.thumbnails?.standard?.url ||
    params.thumbnails?.high?.url ||
    params.thumbnails?.medium?.url ||
    params.thumbnails?.default?.url;
  if (!url) return null;
  const resp = await fetch(url, { signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!resp || !resp.ok) return { note: "Could not download the current thumbnail for analysis." };
  const buffer = Buffer.from(await resp.arrayBuffer());
  const mimeType = resp.headers.get("content-type") || "image/jpeg";
  const result = await analyzeImageAndThumbnail({
    imageBuffer: buffer,
    mimeType,
    topic: params.videoTitle,
    isThumbnail: true,
    userId: params.userId,
    roleName: params.roleName,
  });
  return { currentThumbnailUrl: url, analysis: result } as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------
export type PostLiveSourceType = "URL" | "CHANNEL_VIDEO" | "LIVE_SESSION" | "PROJECT";

export async function analyzePostLiveVideo(params: {
  videoUrlOrId: string;
  sourceType?: PostLiveSourceType;
  preferChannelKey?: YoutubeChannelKey;
  manualTranscript?: string;
  userId: string;
  roleName?: string;
}): Promise<{ id: string }> {
  const imported: ImportedVideo = await importYoutubeVideo({
    videoUrlOrId: params.videoUrlOrId,
    preferChannelKey: params.preferChannelKey,
    userId: params.userId,
  });

  const report = await prisma.postLiveOptimization.create({
    data: {
      sourceType: params.sourceType ?? "URL",
      youtubeVideoId: imported.youtubeVideoId,
      channelKey: imported.channelKey,
      videoUrl: imported.videoUrl,
      durationSec: imported.durationSec,
      currentMetadata: imported.currentMetadata as unknown as Prisma.InputJsonValue,
      status: "ANALYZING",
      createdById: params.userId,
    } satisfies Prisma.PostLiveOptimizationUncheckedCreateInput,
  });

  return runStages(report.id, imported, {
    manualTranscript: params.manualTranscript,
    userId: params.userId,
    roleName: params.roleName,
  });
}

/** Re-run the full analysis for an existing report (in place), e.g. after a manual transcript is pasted. */
export async function reanalyzePostLiveVideo(params: {
  reportId: string;
  manualTranscript?: string;
  userId: string;
  roleName?: string;
}): Promise<{ id: string }> {
  const existing = await prisma.postLiveOptimization.findUnique({ where: { id: params.reportId } });
  if (!existing) throw new Error("Report not found.");
  const imported = await importYoutubeVideo({
    videoUrlOrId: existing.videoUrl,
    preferChannelKey: (existing.channelKey as YoutubeChannelKey | null) ?? undefined,
    userId: params.userId,
  });
  await prisma.postLiveOptimization.update({
    where: { id: params.reportId },
    data: {
      status: "ANALYZING",
      durationSec: imported.durationSec,
      currentMetadata: imported.currentMetadata as unknown as Prisma.InputJsonValue,
    },
  });
  return runStages(params.reportId, imported, {
    manualTranscript: params.manualTranscript,
    userId: params.userId,
    roleName: params.roleName,
  });
}

async function runStages(
  reportId: string,
  imported: ImportedVideo,
  params: { manualTranscript?: string; userId: string; roleName?: string }
): Promise<{ id: string }> {
  const report = { id: reportId };
  const notes: string[] = [];
  let provider: string | null = null;
  let model: string | null = null;
  const remember = (p?: { provider: string; model: string } | null) => {
    if (p) {
      provider = provider ?? p.provider;
      model = model ?? p.model;
    }
  };

  // 1. Transcript (Gemini YouTube-URL / manual).
  let segments: TranscriptSegment[] = [];
  const update: Prisma.PostLiveOptimizationUncheckedUpdateInput = {};
  try {
    const t = await buildTranscript({
      youtubeUrl: imported.videoUrl,
      durationSec: imported.durationSec,
      manualTranscript: params.manualTranscript,
    });
    segments = t.segments;
    update.transcriptSource = t.source;
    update.transcriptJson = segments as unknown as Prisma.InputJsonValue;
    notes.push(t.note);
  } catch (err) {
    notes.push(`Transcript: ${(err as Error).message}`);
  }

  const title = imported.currentMetadata.title || imported.youtubeVideoId;
  const transcriptText = transcriptToPromptText(segments);

  // 2. Chapters.
  let chapters: ChapterItem[] = [];
  if (segments.length) {
    try {
      const c = await generateChapters(segments, imported.durationSec, title, report.id, params.userId, params.roleName);
      if (c) {
        chapters = c.chapters;
        update.chapters = chapters as unknown as Prisma.InputJsonValue;
        update.contentMap = chapters.map((ch) => ({ startSec: ch.startSec, topic: ch.topic || ch.title })) as unknown as Prisma.InputJsonValue;
        remember(c);
      }
    } catch (err) {
      notes.push(`Chapters: ${(err as Error).message}`);
    }
  }

  // 3. Description + tags.
  if (segments.length) {
    try {
      const d = await generateDescriptionAndTags({
        videoTitle: title,
        transcriptText,
        chapters,
        reportId: report.id,
        userId: params.userId,
        roleName: params.roleName,
      });
      if (d) {
        update.proposedDescription = d.description;
        update.tagsIntelligence = d.tagsIntelligence as unknown as Prisma.InputJsonValue;
        remember(d);
      }
    } catch (err) {
      notes.push(`Description/tags: ${(err as Error).message}`);
    }
  }

  // 4. Thumbnail review + improved concepts.
  try {
    const review = await reviewThumbnail({
      thumbnails: imported.currentMetadata.thumbnails as Record<string, { url: string }>,
      videoTitle: title,
      userId: params.userId,
      roleName: params.roleName,
    });
    if (review) update.thumbnailReview = review as unknown as Prisma.InputJsonValue;
  } catch (err) {
    notes.push(`Thumbnail review: ${(err as Error).message}`);
  }
  try {
    const concepts = await generateThumbnailConcepts({
      topic: title,
      projectType: "YouTube Lecture",
      platform: "YouTube",
      userId: params.userId,
      roleName: params.roleName,
      projectId: report.id,
    });
    update.thumbnailConcepts = concepts.concepts as unknown as Prisma.InputJsonValue;
    remember(concepts);
  } catch (err) {
    notes.push(`Thumbnail concepts: ${(err as Error).message}`);
  }

  // 5. Playlist recommendation.
  try {
    const topicText = chapters.map((c) => c.title).join("; ") || title;
    const playlist = await recommendPlaylist({
      channelKey: imported.channelKey,
      videoTitle: title,
      topicText,
      reportId: report.id,
      userId: params.userId,
      roleName: params.roleName,
    });
    if (playlist) update.playlistRecommendation = playlist as unknown as Prisma.InputJsonValue;
  } catch (err) {
    notes.push(`Playlist: ${(err as Error).message}`);
  }

  // 6. Repurpose clips.
  if (segments.length) {
    try {
      const clips = await generateRepurposeClips({
        videoTitle: title,
        segments,
        durationSec: imported.durationSec,
        reportId: report.id,
        userId: params.userId,
        roleName: params.roleName,
      });
      if (clips) update.repurposeClips = clips as unknown as Prisma.InputJsonValue;
    } catch (err) {
      notes.push(`Clips: ${(err as Error).message}`);
    }
  }

  const updated = await prisma.postLiveOptimization.update({
    where: { id: report.id },
    data: {
      ...update,
      status: "READY",
      analysisNote: notes.join(" | ").slice(0, 2000) || null,
      providerUsed: provider,
      modelUsed: model,
    },
  });

  return { id: updated.id };
}
