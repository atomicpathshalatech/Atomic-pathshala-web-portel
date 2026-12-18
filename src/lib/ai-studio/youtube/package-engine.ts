import "server-only";
import { Prisma, ResearchCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseAiJson } from "@/lib/ai/latex-json";
import { studioProviderRouter } from "../router";
import { generateCompleteSeoPackage, SeoTitleOption } from "../seo/engine";
import { generateThumbnailConcepts } from "../thumbnail/engine";
import { analyzeSearchIntent } from "./search-intent-engine";

function inferCategory(subject?: string | null, type?: string | null): ResearchCategory {
  const s = `${subject || ""} ${type || ""}`.toLowerCase();
  if (s.includes("jee")) return "JEE";
  if (s.includes("board") || s.includes("cbse")) return "BOARDS";
  if (s.includes("motiv")) return "MOTIVATIONAL";
  return "NEET";
}

function dedupe(list: string[], max = 40): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const t = (raw || "").trim();
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * §3 + §7 — Build ONE Complete YouTube Package from the real engines.
 * Reuses the SEO package (generates one if missing), real thumbnail concepts, the
 * search-intent report, and the linked ContentOpportunity's competitor references.
 * A single consolidation pass only PICKS/STITCHES (primary title, opening lines,
 * playlist, audience intent, competitor gap, publishing strategy, CTA) — it never
 * re-invents the factual fields, never fabricates metrics, and never claims to know
 * YouTube's algorithm or promises CTR/virality.
 */
export async function buildCompleteYoutubePackage(params: {
  projectId: string;
  category?: ResearchCategory;
  userId: string;
  roleName?: string;
}) {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: params.projectId } });
  const topic = project.topic || project.title;
  const category = params.category ?? inferCategory(project.subject, project.type);
  const language = project.language || "hinglish";

  // 1. Reuse (or generate) the real SEO package
  let seo = await prisma.seoPackage.findFirst({
    where: { projectId: params.projectId },
    orderBy: { createdAt: "desc" },
  });
  if (!seo) {
    seo = await generateCompleteSeoPackage({
      projectId: params.projectId,
      topic,
      subject: project.subject ?? undefined,
      chapter: project.chapter ?? undefined,
      language,
      videoType: project.type,
      channel: project.targetChannel || "MAIN",
      targetAudience: project.targetAudience ?? undefined,
      userId: params.userId,
      roleName: params.roleName,
    });
  }

  const seoTitles: SeoTitleOption[] = Array.isArray(seo.titles) ? (seo.titles as unknown as SeoTitleOption[]) : [];
  const seoKeywords = Array.isArray(seo.targetKeywords) ? seo.targetKeywords : [];

  // 2. Linked opportunity (competitor gap evidence — never invented)
  const opportunity = await prisma.contentOpportunity.findFirst({
    where: { projectId: params.projectId },
    orderBy: { researchedAt: "desc" },
  });
  const competitorRefs = (opportunity?.competitorRefs ?? []) as Array<{
    title?: string;
    url?: string;
    channelName?: string;
  }>;

  // 3. Search intent (best-effort — degrades gracefully)
  let intent = null as Awaited<ReturnType<typeof analyzeSearchIntent>>["result"] | null;
  try {
    const r = await analyzeSearchIntent({
      topic,
      category,
      language,
      projectId: params.projectId,
      userId: params.userId,
      roleName: params.roleName,
    });
    intent = r.result;
  } catch {
    intent = null;
  }

  // 4. Thumbnail concepts (real engine; best-effort)
  let thumbnailConcepts: Array<{ id: string; style: string; headlineText: string }> = [];
  try {
    const t = await generateThumbnailConcepts({
      topic,
      subject: project.subject ?? undefined,
      chapter: project.chapter ?? undefined,
      projectType: project.type,
      targetAudience: project.targetAudience ?? undefined,
      platform: project.platform || "YOUTUBE",
      userId: params.userId,
      roleName: params.roleName,
      projectId: params.projectId,
    });
    thumbnailConcepts = t.concepts.map((c) => ({ id: c.id, style: c.style, headlineText: c.headlineText }));
  } catch {
    thumbnailConcepts = [];
  }

  // 5. One consolidation pass — stitch the missing/derived fields only
  const prompt = [
    `Assemble a Complete YouTube optimization package for Atomic Pathshala (Indian NEET/JEE/Board EdTech).`,
    `Topic: ${topic} | Subject: ${project.subject || "Science"} | Language: ${language}`,
    "",
    "EXISTING SEO TITLE OPTIONS (pick the primary from these; do not invent a new one unless all are weak):",
    JSON.stringify(seoTitles.map((t) => ({ title: t.title, type: t.type, misleadingRisk: t.misleadingRisk }))),
    "",
    "SEARCH INTENT (real signals, may be limited):",
    JSON.stringify(intent ? { primaryIntents: intent.primaryIntents, questions: intent.questions, nextTopics: intent.nextTopics } : "unavailable"),
    "",
    "COMPETITOR REFERENCES (real; use ONLY these for the competitor gap, never invent):",
    JSON.stringify(competitorRefs.slice(0, 10)),
    "",
    "STRICT RULES:",
    "1. Never invent metrics, view counts or search volumes. Never claim to know YouTube's algorithm. Never promise CTR or virality.",
    "2. competitorGap.evidence may ONLY reference the competitor references above (empty array if none).",
    "3. primaryTitle should be copied from an option above (improve wording only if every option has HIGH misleadingRisk).",
    "",
    "Return strict JSON:",
    "{",
    '  "primaryTitle": string,',
    '  "primaryTitleReason": string,',
    '  "openingLines": string[] (2-3 first description lines optimized for clarity, not clickbait),',
    '  "playlistRecommendation": string,',
    '  "cta": string,',
    '  "audienceIntent": { "summary": string, "intents": Array<{ "query": string, "why": string }> },',
    '  "competitorGap": { "summary": string, "gaps": string[], "evidence": Array<{ "title": string, "url": string }> },',
    '  "publishingStrategy": string',
    "}",
  ].join("\n");

  const aiRes = await studioProviderRouter.generateText({
    prompt,
    systemPrompt:
      "You are a YouTube packaging strategist. Stitch provided real material into one package. Output strict valid JSON. Stay honest and evidence-bound.",
    taskType: "SEO",
    responseFormat: "json",
    feature: "YOUTUBE_PACKAGE",
    userId: params.userId,
    roleName: params.roleName,
    projectId: params.projectId,
  });

  const c = (parseAiJson(aiRes.text) as Record<string, unknown> | null) || {};

  const primaryTitle =
    (typeof c.primaryTitle === "string" && c.primaryTitle.trim()) ||
    seoTitles[0]?.title ||
    topic;
  const targetSearchPhrases = dedupe([
    ...(intent?.primaryIntents.map((i) => i.query) ?? []),
    ...seoKeywords,
  ]);
  const relatedKeywords = dedupe([
    ...seoKeywords,
    ...(intent?.evidence.suggestions ?? []),
  ]);

  const created = await prisma.$transaction(async (tx) => {
    const pkg = await tx.youtubePackage.create({
      data: {
        projectId: params.projectId,
        primaryTitle,
        primaryTitleReason: typeof c.primaryTitleReason === "string" ? c.primaryTitleReason : null,
        titleOptions: seoTitles as unknown as Prisma.InputJsonValue,
        description: seo.description ?? "",
        openingLines: (Array.isArray(c.openingLines) ? c.openingLines : []) as unknown as Prisma.InputJsonValue,
        chapters: (seo.chapters ?? []) as unknown as Prisma.InputJsonValue,
        hashtags: Array.isArray(seo.hashtags) ? seo.hashtags : [],
        tags: Array.isArray(seo.tags) ? seo.tags : [],
        targetSearchPhrases,
        relatedKeywords,
        playlistRecommendation: typeof c.playlistRecommendation === "string" ? c.playlistRecommendation : null,
        pinnedComment: seo.pinnedComment ?? null,
        cta: typeof c.cta === "string" ? c.cta : null,
        thumbnailConceptIds: thumbnailConcepts as unknown as Prisma.InputJsonValue,
        audienceIntent: (c.audienceIntent ?? null) as Prisma.InputJsonValue,
        competitorGap: (c.competitorGap ?? null) as Prisma.InputJsonValue,
        publishingStrategy: typeof c.publishingStrategy === "string" ? c.publishingStrategy : null,
        seoPackageId: seo.id,
        sourceOpportunityId: opportunity?.id ?? null,
        providerUsed: aiRes.provider,
        modelUsed: aiRes.model,
        createdById: params.userId,
      },
    });

    await tx.contentHistory.create({
      data: {
        projectId: params.projectId,
        entityType: "SEO",
        entityId: pkg.id,
        version: 1,
        snapshot: { kind: "YOUTUBE_PACKAGE", primaryTitle, provider: aiRes.provider },
        changeSummary: `Built Complete YouTube Package (${aiRes.provider})`,
        actorId: params.userId,
      },
    });

    return pkg;
  });

  return created;
}
