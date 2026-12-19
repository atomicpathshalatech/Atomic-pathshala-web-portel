import "server-only";
import { prisma } from "@/lib/prisma";
import { parseAiJson } from "@/lib/ai/latex-json";
import { studioProviderRouter } from "../router";
import { persistGeneratedStudioAsset } from "../storage";
import { submitVideoGenerationJob } from "../video/providers";
import { formatBrandContextForPrompt } from "../seo/brand-context";

/**
 * Prompt 07 §4 — Animation Studio.
 *
 * Storyboard-based generation of educational animations (chemistry / molecular
 * / diagram / concept / intro / logo / ad / faculty intro). Reuses existing
 * engines — no new paid dependency:
 *  - Molecular / chemistry stills: openchemlib depiction from SMILES (offline,
 *    deterministic, no API key).
 *  - Diagram / concept / logo / intro stills: studioProviderRouter.generateImage.
 *  - Optional MOTION clips: the existing video providers (text- or image-to-
 *    video). If no video provider is configured the scene stays a still — we
 *    never show fake progress or fake render completion (§7).
 */

export const ANIMATION_TYPES = [
  "CHEMISTRY",
  "MOLECULAR",
  "DIAGRAM",
  "CONCEPT",
  "INTRO",
  "LOGO",
  "AD",
  "FACULTY_INTRO",
] as const;
export type AnimationType = (typeof ANIMATION_TYPES)[number];

export interface AnimationScene {
  id: string;
  title: string;
  visualPrompt: string;
  chemistrySmiles?: string;
  chemistrySvg?: string;
  diagramSpec?: string;
  durationSec: number;
  cameraMovement?: string;
  transition?: string;
  narration?: string;
  motionLevel?: string;
  stillAssetId?: string;
  stillUrl?: string;
  clipVideoGenId?: string;
}

function asScenes(v: unknown): AnimationScene[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => {
    const o = (s ?? {}) as Partial<AnimationScene>;
    return {
      id: typeof o.id === "string" && o.id ? o.id : `scene-${Math.random().toString(36).slice(2, 9)}`,
      title: typeof o.title === "string" ? o.title : "Scene",
      visualPrompt: typeof o.visualPrompt === "string" ? o.visualPrompt : "",
      chemistrySmiles: typeof o.chemistrySmiles === "string" ? o.chemistrySmiles : undefined,
      chemistrySvg: typeof o.chemistrySvg === "string" ? o.chemistrySvg : undefined,
      diagramSpec: typeof o.diagramSpec === "string" ? o.diagramSpec : undefined,
      durationSec: Number.isFinite(Number(o.durationSec)) ? Math.max(2, Math.min(15, Number(o.durationSec))) : 5,
      cameraMovement: typeof o.cameraMovement === "string" ? o.cameraMovement : undefined,
      transition: typeof o.transition === "string" ? o.transition : undefined,
      narration: typeof o.narration === "string" ? o.narration : undefined,
      motionLevel: typeof o.motionLevel === "string" ? o.motionLevel : undefined,
      stillAssetId: typeof o.stillAssetId === "string" ? o.stillAssetId : undefined,
      stillUrl: typeof o.stillUrl === "string" ? o.stillUrl : undefined,
      clipVideoGenId: typeof o.clipVideoGenId === "string" ? o.clipVideoGenId : undefined,
    };
  });
}

/** Depict a SMILES string as an SVG via openchemlib (offline, no API key). */
export async function renderChemistrySvg(smiles: string, w = 480, h = 360): Promise<string | null> {
  const clean = smiles.trim();
  if (!clean) return null;
  try {
    const mod = (await import("openchemlib")) as unknown as { default?: unknown };
    const OCL = (mod.default ?? mod) as {
      Molecule: { fromSmiles: (s: string) => { toSVG: (w: number, h: number, id: string, opts?: Record<string, unknown>) => string } };
    };
    const mol = OCL.Molecule.fromSmiles(clean);
    return mol.toSVG(w, h, "mol", {
      autoCrop: true,
      autoCropMargin: 8,
      suppressChiralText: true,
      suppressCIPParity: true,
      factorTextSize: 1.15,
    });
  } catch {
    return null;
  }
}

export async function generateAnimationStoryboard(params: {
  title: string;
  animationType: AnimationType;
  topic?: string;
  subject?: string;
  aspectRatio?: "16:9" | "9:16" | "1:1";
  sceneCount?: number;
  userId: string;
  roleName?: string;
}) {
  const sceneCount = Math.max(2, Math.min(8, params.sceneCount ?? 5));
  const prompt = [
    `Create a storyboard of ${sceneCount} scenes for an educational ${params.animationType} animation for Atomic Pathshala.`,
    `Title: ${params.title}`,
    params.topic ? `Topic: ${params.topic}` : "",
    params.subject ? `Subject: ${params.subject}` : "",
    "",
    formatBrandContextForPrompt(),
    "",
    "For MOLECULAR / CHEMISTRY scenes, where a specific molecule is shown, include a valid SMILES string in `chemistrySmiles` (it will be depicted exactly). Otherwise leave it empty.",
    "Keep each scene 3–6 seconds. Narration is short, in natural Hinglish where appropriate. No garbled/gibberish on-screen text.",
    "",
    "Return STRICT JSON only:",
    "{",
    '  "scenes": [ {',
    '    "title": string,',
    '    "visualPrompt": string,   // what the viewer sees — clean, high-contrast, on-brand',
    '    "chemistrySmiles": string, // valid SMILES or ""',
    '    "diagramSpec": string,     // short description of any labelled diagram, or ""',
    '    "durationSec": number,',
    '    "cameraMovement": string,  // e.g. Slow Push In, Pan Right, Static',
    '    "transition": string,      // e.g. Cut, Fade, Wipe',
    '    "narration": string,',
    '    "motionLevel": string      // Low | Medium | High',
    "  } ]",
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await studioProviderRouter.generateText({
    prompt,
    systemPrompt: "You are a storyboard director for Indian EdTech explainer animations. Output strict valid JSON only.",
    taskType: "CONTENT_PLANNING",
    responseFormat: "json",
    feature: "CONTENT_STUDIO_ANIMATION_STORYBOARD",
    userId: params.userId,
    roleName: params.roleName,
  });

  const parsed = (parseAiJson(res.text) || {}) as { scenes?: unknown };
  const scenes = asScenes(parsed.scenes).slice(0, sceneCount);

  // Depict any molecular structures up front (offline, fast, free).
  for (const scene of scenes) {
    if (scene.chemistrySmiles) {
      const svg = await renderChemistrySvg(scene.chemistrySmiles);
      if (svg) scene.chemistrySvg = svg;
    }
  }

  return prisma.animationProject.create({
    data: {
      title: params.title,
      animationType: params.animationType,
      topic: params.topic ?? null,
      subject: params.subject ?? null,
      aspectRatio: params.aspectRatio ?? "16:9",
      scenesJson: scenes,
      status: scenes.length > 0 ? "READY" : "FAILED",
      note: scenes.length > 0 ? null : "The model returned no usable scenes — try again or refine the title/topic.",
      providerUsed: res.provider,
      modelUsed: res.model,
      createdById: params.userId,
    },
  });
}

async function loadScenes(projectId: string): Promise<{ project: Awaited<ReturnType<typeof prisma.animationProject.findUnique>>; scenes: AnimationScene[] }> {
  const project = await prisma.animationProject.findUnique({ where: { id: projectId } });
  return { project, scenes: project ? asScenes(project.scenesJson) : [] };
}

/** Render a single scene's still image (chemistry depiction or AI image). */
export async function renderAnimationStill(params: {
  projectId: string;
  sceneId: string;
  userId: string;
  roleName?: string;
}) {
  const { project, scenes } = await loadScenes(params.projectId);
  if (!project) throw new Error("Animation project not found.");
  const scene = scenes.find((s) => s.id === params.sceneId);
  if (!scene) throw new Error("Scene not found.");

  const aspect = project.aspectRatio === "9:16" ? "9:16" : project.aspectRatio === "1:1" ? "1:1" : "16:9";
  const size = aspect === "9:16" ? "1024x1792" : aspect === "1:1" ? "1024x1024" : "1792x1024";

  // Chemistry structures: already depicted as SVG — no image-gen needed.
  if (scene.chemistrySmiles && !scene.chemistrySvg) {
    const svg = await renderChemistrySvg(scene.chemistrySmiles);
    if (svg) scene.chemistrySvg = svg;
  }

  const img = await studioProviderRouter.generateImage({
    prompt: `${scene.visualPrompt}. Clean, high-contrast educational ${project.animationType.toLowerCase()} frame, on-brand (Atomic Pathshala blue #0050cb), bold readable typography, no garbled text.`,
    size: size as "1024x1024" | "1792x1024" | "1024x1792",
    quality: "hd",
    feature: "CONTENT_STUDIO_ANIMATION_STILL",
    userId: params.userId,
    roleName: params.roleName,
  });

  const { generatedAsset } = await persistGeneratedStudioAsset({
    userId: params.userId,
    assetType: "IMAGE",
    buffer: img.buffer,
    filename: `anim-${project.id}-${scene.id}.png`,
    mimeType: img.mimeType,
    title: `${project.title} — ${scene.title}`,
    prompt: scene.visualPrompt,
    provider: img.provider,
    model: img.model,
  });

  scene.stillAssetId = generatedAsset.id;
  scene.stillUrl = generatedAsset.publicUrl || `/api/files/${generatedAsset.fileAssetId}/open`;

  await prisma.animationProject.update({
    where: { id: project.id },
    data: { scenesJson: scenes },
  });

  return { scene, assetUrl: scene.stillUrl };
}

/**
 * Render a scene's MOTION clip via the existing video providers. Image-to-video
 * when a still exists, otherwise text-to-video. Throws clearly when no video
 * provider is configured — never fakes a render.
 */
export async function renderAnimationMotion(params: {
  projectId: string;
  sceneId: string;
  provider: string;
  model: string;
  userId: string;
  roleName?: string;
}) {
  const { project, scenes } = await loadScenes(params.projectId);
  if (!project) throw new Error("Animation project not found.");
  const scene = scenes.find((s) => s.id === params.sceneId);
  if (!scene) throw new Error("Scene not found.");

  const { videoGen } = await submitVideoGenerationJob({
    provider: params.provider,
    model: params.model,
    mode: scene.stillUrl ? "IMAGE_TO_VIDEO" : "TEXT_TO_VIDEO",
    prompt: scene.visualPrompt,
    aspectRatio: project.aspectRatio,
    durationSec: scene.durationSec,
    referenceImageUrl: scene.stillUrl,
    cameraMovement: scene.cameraMovement,
    mood: scene.motionLevel,
    userId: params.userId,
    roleName: params.roleName,
  });

  scene.clipVideoGenId = videoGen.id;
  await prisma.animationProject.update({
    where: { id: project.id },
    data: { scenesJson: scenes },
  });

  return { videoGenId: videoGen.id };
}

/** Load a project and merge the live status/url of any motion clips. */
export async function getAnimationProject(id: string) {
  const project = await prisma.animationProject.findUnique({ where: { id } });
  if (!project) return null;
  const scenes = asScenes(project.scenesJson);
  const clipIds = scenes.map((s) => s.clipVideoGenId).filter((x): x is string => Boolean(x));
  const clips = clipIds.length
    ? await prisma.videoGeneration.findMany({
        where: { id: { in: clipIds } },
        select: { id: true, status: true, progress: true, videoUrl: true, errorMessage: true },
      })
    : [];
  const clipById = new Map(clips.map((c) => [c.id, c]));
  const scenesWithClips = scenes.map((s) => ({
    ...s,
    clip: s.clipVideoGenId ? clipById.get(s.clipVideoGenId) ?? null : null,
  }));
  return { project, scenes: scenesWithClips };
}

export async function listAnimationProjects(userId: string, limit = 25) {
  return prisma.animationProject.findMany({
    where: { createdById: userId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      title: true,
      animationType: true,
      aspectRatio: true,
      status: true,
      createdAt: true,
    },
  });
}
