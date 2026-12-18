import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseAiJson } from "@/lib/ai/latex-json";
import { createStudioJob, updateStudioJobProgress } from "../jobs";
import { studioProviderRouter } from "../router";
import { MUSIC_PRESETS, SFX_CATEGORIES } from "../music/capabilities";
import { generateContentPlan } from "./planner";
import { generateFullScript } from "./script-studio";
import { generateStoryboardFromScript } from "./storyboard";
import { generateThumbnailConcepts } from "../thumbnail/engine";
import { generateCompleteSeoPackage } from "../seo/engine";
import {
  searchYouTubeTrends,
  fetchEducationNewsRss,
  fetchYouTubeSearchSuggestions,
} from "../research/sources";
import { runTextRefinementPipeline, degenericizeWithCreatorStyle } from "../authenticity/text-engine";
import {
  PACKAGE_SECTION_KEYS,
  PackageSectionKey,
  SECTION_LABELS,
} from "./package-sections";

export const PACKAGE_JOB_TASK_TYPE = "CONTENT_PACKAGE";

interface SectionResult {
  payload: Record<string, unknown>;
  provider?: string;
  model?: string;
}

function durationForType(type: string): number {
  if (/SHORT|REEL/i.test(type)) return 45;
  if (/THUMBNAIL/i.test(type)) return 60;
  if (/CINEMATIC|PROMO|ADVERT/i.test(type)) return 90;
  return 480;
}

/** Map the project's short language code to the refinement engine's label. */
function refinementLanguage(lang: string): string {
  const l = lang.toLowerCase();
  if (l === "hi" || l === "hindi") return "Hindi";
  if (l === "hinglish") return "Hinglish – English Script Only";
  return "English";
}

async function getLatestPlan(projectId: string) {
  return prisma.contentPlan.findFirst({
    where: { projectId },
    orderBy: { version: "desc" },
  });
}

async function getActiveScript(projectId: string) {
  return (
    (await prisma.contentScript.findFirst({ where: { projectId, isActive: true } })) ??
    (await prisma.contentScript.findFirst({ where: { projectId }, orderBy: { version: "desc" } }))
  );
}

/** Create the 10 section rows for a project if they don't exist yet. */
export async function ensurePackageSections(projectId: string, userId: string) {
  const existing = await prisma.contentPackageSection.findMany({
    where: { projectId },
    select: { sectionKey: true },
  });
  const have = new Set(existing.map((s) => s.sectionKey));
  const missing = PACKAGE_SECTION_KEYS.filter((k) => !have.has(k));
  if (missing.length > 0) {
    await prisma.contentPackageSection.createMany({
      data: missing.map((sectionKey) => ({
        projectId,
        sectionKey,
        status: "PENDING" as const,
        createdById: userId,
      })),
      skipDuplicates: true,
    });
  }
}

/** Persist a successful section generation + a version snapshot. */
async function writeSectionReady(
  projectId: string,
  key: PackageSectionKey,
  res: SectionResult,
  userId: string
) {
  const current = await prisma.contentPackageSection.findUnique({
    where: { projectId_sectionKey: { projectId, sectionKey: key } },
  });
  const nextVersion = (current?.version ?? 0) + 1;

  const section = await prisma.contentPackageSection.update({
    where: { projectId_sectionKey: { projectId, sectionKey: key } },
    data: {
      status: "READY",
      version: nextVersion,
      payloadJson: res.payload as Prisma.InputJsonValue,
      provider: res.provider ?? null,
      model: res.model ?? null,
      errorMessage: null,
    },
  });

  await prisma.contentPackageSectionVersion.create({
    data: {
      sectionId: section.id,
      versionNumber: nextVersion,
      label: `${SECTION_LABELS[key]} v${nextVersion}`,
      payloadJson: res.payload as Prisma.InputJsonValue,
      provider: res.provider ?? null,
      model: res.model ?? null,
      createdById: userId,
    },
  });

  return section;
}

async function writeSectionFailed(projectId: string, key: PackageSectionKey, message: string) {
  await prisma.contentPackageSection
    .update({
      where: { projectId_sectionKey: { projectId, sectionKey: key } },
      data: { status: "FAILED", errorMessage: message.slice(0, 1000) },
    })
    .catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Per-section generators. Each reads what it needs from the DB so a single
// section can be regenerated independently of the others.
// ---------------------------------------------------------------------------

async function genStrategyResearch(
  projectId: string,
  userId: string,
  roleName: string | undefined
): Promise<{ strategy: SectionResult; research: SectionResult }> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const { plan, providerUsed, modelUsed } = await generateContentPlan({
    projectId,
    topic: project.topic || project.title,
    subject: project.subject ?? undefined,
    chapter: project.chapter ?? undefined,
    audience: project.targetAudience ?? undefined,
    language: project.language,
    medium: project.language,
    contentFormat: project.type,
    platform: project.platform || "YOUTUBE",
    targetDurationSec: durationForType(project.type),
    tone: "Educational",
    objective: project.objective ?? undefined,
    userId,
    roleName,
  });
  const d = (plan.planData as Record<string, unknown>) || {};
  const strategy: SectionResult = {
    provider: providerUsed,
    model: modelUsed,
    payload: {
      planId: plan.id,
      contentObjective: d.contentObjective ?? null,
      videoAngle: d.videoAngle ?? null,
      openingHook: d.openingHook ?? null,
      cta: d.cta ?? null,
      retentionPoints: d.retentionPoints ?? [],
      segmentStructure: d.segmentStructure ?? [],
    },
  };
  // Evidence anchoring (§Prompt 04): attach REAL fetched sources so the package's
  // research is grounded, not only plan-derived. Best-effort — never blocks.
  const evidence = await gatherResearchEvidence(project.topic || project.title, project.id);
  const research: SectionResult = {
    provider: providerUsed,
    model: modelUsed,
    payload: {
      planId: plan.id,
      audience: d.audience ?? null,
      targetViewer: d.targetViewer ?? null,
      examples: d.examples ?? [],
      questionPoints: d.questionPoints ?? [],
      diagramRequirements: d.diagramRequirements ?? [],
      animationRequirements: d.animationRequirements ?? [],
      shortsOpportunities: d.shortsOpportunities ?? [],
      realSources: evidence.sources,
      searchSuggestions: evidence.suggestions,
      linkedOpportunity: evidence.opportunity,
      evidenceNote:
        evidence.sources.length > 0
          ? "Grounded in real fetched YouTube/News sources below (no invented metrics)."
          : "No external sources fetched (check YouTube API key / network). Research is plan-derived only.",
    },
  };
  return { strategy, research };
}

/** Best-effort real-evidence fetch for the package RESEARCH section (§Prompt 04). */
async function gatherResearchEvidence(topic: string, projectId: string) {
  try {
    const [trends, news, suggestions, opportunity] = await Promise.all([
      searchYouTubeTrends(topic, 6).catch(() => []),
      fetchEducationNewsRss(`${topic} NEET JEE NCERT`).catch(() => []),
      fetchYouTubeSearchSuggestions(topic, "hi", "IN").catch(() => []),
      prisma.contentOpportunity
        .findFirst({ where: { projectId }, orderBy: { researchedAt: "desc" } })
        .catch(() => null),
    ]);
    const sources = [...trends, ...news]
      .slice(0, 16)
      .map((s) => ({ title: s.title, url: s.url, sourceType: s.sourceType, publishedAt: s.publishedAt }));
    return {
      sources,
      suggestions: suggestions.slice(0, 15),
      opportunity: opportunity
        ? { id: opportunity.id, topic: opportunity.topic, opportunityScore: opportunity.opportunityScore }
        : null,
    };
  } catch {
    return { sources: [], suggestions: [] as string[], opportunity: null };
  }
}

async function genScript(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const plan = await getLatestPlan(projectId);
  const planSummary = plan ? JSON.stringify(plan.planData).slice(0, 4000) : undefined;
  const script = await generateFullScript({
    projectId,
    topic: project.topic || project.title,
    language: project.language,
    medium: project.language,
    style: "Educational",
    targetDurationSec: durationForType(project.type),
    planSummary,
    userId,
    roleName,
  });
  // Creator-style + de-generic finishing pass (§Prompt 03) on the displayed
  // script body — best-effort; the stored script record is left untouched so the
  // storyboard/voice engines keep reading the canonical version.
  let styledBody = script.bodyMarkdown;
  let styleProvider: string | undefined;
  if (script.bodyMarkdown) {
    const styled = await degenericizeWithCreatorStyle({
      text: script.bodyMarkdown,
      language: refinementLanguage(project.language),
      contentType: "Video Script",
      userId,
      roleName,
      projectId,
    });
    if (styled) {
      styledBody = styled.text;
      styleProvider = styled.provider;
    }
  }
  return {
    provider: styleProvider ?? script.providerUsed ?? undefined,
    model: script.modelUsed ?? undefined,
    payload: {
      scriptId: script.id,
      title: script.title,
      hook: script.hook,
      cta: script.cta,
      bodyMarkdown: styledBody,
      creatorStyled: styledBody !== script.bodyMarkdown,
      sections: script.sectionsJson,
      wordCount: script.wordCount,
      estimatedDurationSec: script.estimatedDurationSec,
    },
  };
}

async function genVoice(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const script = await getActiveScript(projectId);
  if (!script?.bodyMarkdown) throw new Error("A script is required before the voiceover script can be written.");
  const refined = await runTextRefinementPipeline({
    request: {
      inputText: script.bodyMarkdown,
      action: "HUMANIZE",
      contentType: "Voiceover Script",
      language: refinementLanguage(project.language),
      mode: "Natural Creator Voice",
      targetAudience: project.targetAudience || "NEET/JEE/Board students",
      platform: project.platform || "YouTube",
      seoMode: false,
      targetLength: "Medium",
      projectId,
    },
    userId,
    roleName,
  });
  return {
    provider: refined.provider,
    model: refined.model,
    payload: {
      voiceoverScript: refined.refinedText,
      qualityAssessment: refined.qualityAssessment,
      note: "Use the 'Generate voiceover audio' action to synthesize this with a selected voice profile.",
    },
  };
}

async function genVisuals(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const script = await getActiveScript(projectId);
  if (!script) throw new Error("A script is required before the storyboard can be generated.");
  const storyboard = await generateStoryboardFromScript({
    projectId,
    scriptId: script.id,
    aspectRatio: "16:9",
    userId,
    roleName,
  });
  const scenes = await prisma.storyboardScene.findMany({
    where: { storyboardId: storyboard.id },
    orderBy: { orderIndex: "asc" },
  });
  return {
    payload: {
      storyboardId: storyboard.id,
      sceneCount: scenes.length,
      scenes: scenes.map((s) => ({
        orderIndex: s.orderIndex,
        title: s.title,
        narrationText: s.narrationText,
        visualPrompt: s.visualPrompt,
        requiredVideo: s.requiredVideo,
        animationNotes: s.animationNotes,
      })),
      bRollSuggestions: scenes.map((s) => s.requiredVideo).filter(Boolean),
      note: "Use the 'Generate AI video clips' action per scene to produce footage.",
    },
  };
}

async function genMusic(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const res = await studioProviderRouter.generateText({
    prompt: [
      `Suggest background music and sound-effect cues for an Atomic Pathshala ${project.type} on "${project.topic || project.title}".`,
      `Audience: ${project.targetAudience || "NEET/JEE/Board students"}. Platform: ${project.platform || "YouTube"}.`,
      `Choose music moods ONLY from this list: ${MUSIC_PRESETS.join(", ")}.`,
      `Choose SFX categories ONLY from this list: ${SFX_CATEGORIES.join(", ")}.`,
      "",
      "Return strict JSON:",
      '{ "musicSuggestions": [{ "preset": string, "placement": string, "reason": string }],',
      '  "sfxSuggestions": [{ "category": string, "cue": string, "placement": string }] }',
    ].join("\n"),
    systemPrompt: "You are a video audio director. Output strict valid JSON.",
    taskType: "CONTENT_PLANNING",
    responseFormat: "json",
    feature: "CONTENT_PACKAGE_MUSIC",
    userId,
    roleName,
    projectId,
  });
  const parsed = (parseAiJson(res.text) as Record<string, unknown>) || {};
  return {
    provider: res.provider,
    model: res.model,
    payload: {
      musicSuggestions: parsed.musicSuggestions ?? [],
      sfxSuggestions: parsed.sfxSuggestions ?? [],
      note: "Use the 'Render music / SFX' action to generate actual audio.",
    },
  };
}

async function genThumbnail(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const res = await generateThumbnailConcepts({
    topic: project.topic || project.title,
    subject: project.subject ?? undefined,
    chapter: project.chapter ?? undefined,
    projectType: project.type,
    targetAudience: project.targetAudience ?? undefined,
    platform: project.platform || "YOUTUBE",
    userId,
    roleName,
    projectId,
  });
  return {
    provider: res.provider,
    model: res.model,
    payload: {
      concepts: res.concepts,
      note: "Use the 'Render thumbnail image' action to turn a concept into an image.",
    },
  };
}

async function genSeo(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const script = await getActiveScript(projectId);
  const seo = await generateCompleteSeoPackage({
    projectId,
    topic: project.topic || project.title,
    subject: project.subject ?? undefined,
    chapter: project.chapter ?? undefined,
    language: project.language === "en" ? "english" : project.language,
    videoType: project.type,
    channel: project.targetChannel || "MAIN",
    targetAudience: project.targetAudience ?? undefined,
    scriptText: script?.bodyMarkdown ?? undefined,
    userId,
    roleName,
  });
  const s = seo as unknown as Record<string, unknown>;
  return {
    payload: {
      seoPackageId: s.id ?? null,
      titles: s.titles ?? [],
      description: s.description ?? null,
      tags: s.tags ?? [],
      hashtags: s.hashtags ?? [],
      chapters: s.chapters ?? [],
    },
  };
}

async function genSocial(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const script = await getActiveScript(projectId);
  const res = await studioProviderRouter.generateText({
    prompt: [
      `Adapt this content into social-media posts for Atomic Pathshala.`,
      `Topic: ${project.topic || project.title}. Audience: ${project.targetAudience || "NEET/JEE/Board students"}.`,
      script?.hook ? `Hook: ${script.hook}` : "",
      script?.bodyMarkdown ? `Script excerpt:\n${script.bodyMarkdown.slice(0, 2000)}` : "",
      "",
      "Return strict JSON:",
      '{ "instagramReel": { "caption": string, "hook": string, "hashtags": string[] },',
      '  "youtubeCommunity": string,',
      '  "whatsappBroadcast": string,',
      '  "instagramStory": string }',
    ]
      .filter(Boolean)
      .join("\n"),
    systemPrompt: "You are a social media manager for an Indian EdTech brand. Output strict valid JSON.",
    taskType: "SEO",
    responseFormat: "json",
    feature: "CONTENT_PACKAGE_SOCIAL",
    userId,
    roleName,
    projectId,
  });
  const parsed = (parseAiJson(res.text) as Record<string, unknown>) || {};
  return { provider: res.provider, model: res.model, payload: parsed };
}

async function genPublishing(projectId: string, userId: string, roleName?: string): Promise<SectionResult> {
  const project = await prisma.contentProject.findUniqueOrThrow({ where: { id: projectId } });
  const res = await studioProviderRouter.generateText({
    prompt: [
      `Give publishing recommendations for an Atomic Pathshala ${project.type} on "${project.topic || project.title}".`,
      `Platform: ${project.platform || "YouTube"}. Audience: ${project.targetAudience || "NEET/JEE/Board students"} (IST timezone).`,
      "",
      "Return strict JSON:",
      '{ "bestPublishWindow": string, "playlist": string, "crossPostPlan": string[],',
      '  "hashtagStrategy": string, "preLaunchChecklist": string[], "firstHourActions": string[] }',
    ].join("\n"),
    systemPrompt: "You are a YouTube growth strategist for Indian EdTech. Output strict valid JSON. Never promise guaranteed views.",
    taskType: "SEO",
    responseFormat: "json",
    feature: "CONTENT_PACKAGE_PUBLISHING",
    userId,
    roleName,
    projectId,
  });
  const parsed = (parseAiJson(res.text) as Record<string, unknown>) || {};
  return { provider: res.provider, model: res.model, payload: parsed };
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export interface PackageRunReport {
  jobId: string;
  completed: PackageSectionKey[];
  failed: { key: PackageSectionKey; error: string }[];
  skippedApproved: PackageSectionKey[];
}

/**
 * Generate (or regenerate) a Content Package. Partial-safe: a failure in one
 * section never discards the others. Idempotent/resumable: already-APPROVED
 * sections are skipped (never overwritten), so the Phase-B worker can safely
 * call this again with the remaining keys if the initial run died.
 */
export async function runContentPackage(params: {
  projectId: string;
  userId: string;
  roleName?: string;
  jobId?: string;
  only?: PackageSectionKey[];
}): Promise<PackageRunReport> {
  const { projectId, userId, roleName } = params;
  await ensurePackageSections(projectId, userId);

  const sections = await prisma.contentPackageSection.findMany({ where: { projectId } });
  const approved = new Set(sections.filter((s) => s.status === "APPROVED").map((s) => s.sectionKey));

  const requested = params.only?.length ? params.only : [...PACKAGE_SECTION_KEYS];
  const keys = requested.filter((k) => !approved.has(k));
  const skippedApproved = requested.filter((k) => approved.has(k));

  const job = params.jobId
    ? await prisma.aiGenerationJob.findUnique({ where: { id: params.jobId } })
    : await createStudioJob({ userId, projectId, modality: "TEXT", taskType: PACKAGE_JOB_TASK_TYPE });
  const jobId = job?.id ?? (await createStudioJob({ userId, projectId, modality: "TEXT", taskType: PACKAGE_JOB_TASK_TYPE })).id;

  await updateStudioJobProgress({ jobId, status: "PROCESSING", progress: 2 });

  const report: PackageRunReport = { jobId, completed: [], failed: [], skippedApproved };
  let done = 0;

  const runOne = async (key: PackageSectionKey, produce: () => Promise<SectionResult>) => {
    await prisma.contentPackageSection
      .update({
        where: { projectId_sectionKey: { projectId, sectionKey: key } },
        data: { status: "GENERATING", jobId },
      })
      .catch(() => undefined);
    try {
      const res = await produce();
      await writeSectionReady(projectId, key, res, userId);
      report.completed.push(key);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await writeSectionFailed(projectId, key, msg);
      report.failed.push({ key, error: msg });
    } finally {
      done += 1;
      await updateStudioJobProgress({
        jobId,
        progress: Math.min(99, 2 + Math.round((done / keys.length) * 96)),
      }).catch(() => undefined);
    }
  };

  // Strategy + Research share one plan call — run together if either requested.
  if (keys.includes("STRATEGY") || keys.includes("RESEARCH")) {
    try {
      const { strategy, research } = await genStrategyResearch(projectId, userId, roleName);
      if (keys.includes("STRATEGY")) {
        await prisma.contentPackageSection
          .update({ where: { projectId_sectionKey: { projectId, sectionKey: "STRATEGY" } }, data: { status: "GENERATING", jobId } })
          .catch(() => undefined);
        await writeSectionReady(projectId, "STRATEGY", strategy, userId);
        report.completed.push("STRATEGY");
        done += 1;
      }
      if (keys.includes("RESEARCH")) {
        await prisma.contentPackageSection
          .update({ where: { projectId_sectionKey: { projectId, sectionKey: "RESEARCH" } }, data: { status: "GENERATING", jobId } })
          .catch(() => undefined);
        await writeSectionReady(projectId, "RESEARCH", research, userId);
        report.completed.push("RESEARCH");
        done += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (keys.includes("STRATEGY")) {
        await writeSectionFailed(projectId, "STRATEGY", msg);
        report.failed.push({ key: "STRATEGY", error: msg });
        done += 1;
      }
      if (keys.includes("RESEARCH")) {
        await writeSectionFailed(projectId, "RESEARCH", msg);
        report.failed.push({ key: "RESEARCH", error: msg });
        done += 1;
      }
    }
    await updateStudioJobProgress({
      jobId,
      progress: Math.min(99, 2 + Math.round((done / keys.length) * 96)),
    }).catch(() => undefined);
  }

  if (keys.includes("SCRIPT")) await runOne("SCRIPT", () => genScript(projectId, userId, roleName));
  if (keys.includes("VOICE")) await runOne("VOICE", () => genVoice(projectId, userId, roleName));
  if (keys.includes("VISUALS")) await runOne("VISUALS", () => genVisuals(projectId, userId, roleName));
  if (keys.includes("MUSIC")) await runOne("MUSIC", () => genMusic(projectId, userId, roleName));
  if (keys.includes("THUMBNAIL")) await runOne("THUMBNAIL", () => genThumbnail(projectId, userId, roleName));
  if (keys.includes("SEO")) await runOne("SEO", () => genSeo(projectId, userId, roleName));
  if (keys.includes("SOCIAL")) await runOne("SOCIAL", () => genSocial(projectId, userId, roleName));
  if (keys.includes("PUBLISHING")) await runOne("PUBLISHING", () => genPublishing(projectId, userId, roleName));

  const anyFailed = report.failed.length > 0;
  await updateStudioJobProgress({
    jobId,
    status: anyFailed ? "FAILED" : "COMPLETED",
    progress: 100,
    errorMessage: anyFailed
      ? `${report.failed.length} section(s) failed: ${report.failed.map((f) => f.key).join(", ")}`
      : undefined,
    outputPayload: {
      completed: report.completed,
      failed: report.failed,
      skippedApproved: report.skippedApproved,
    },
  }).catch(() => undefined);

  return report;
}
