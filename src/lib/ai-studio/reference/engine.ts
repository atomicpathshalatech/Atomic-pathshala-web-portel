import "server-only";
import { prisma } from "@/lib/prisma";
import { parseAiJson } from "@/lib/ai/latex-json";
import { geminiKeys, VIDEO_MODELS, GeminiHttpError } from "@/lib/recorded-lectures/ai/gemini";
import { studioProviderRouter } from "../router";
import { formatBrandContextForPrompt } from "../seo/brand-context";

/**
 * Prompt 07 §5 — Reference Video Workflow.
 *
 * Analyzes an accessible reference video (URL, via Gemini video understanding)
 * or a pasted description, and produces an ORIGINAL Atomic Pathshala production
 * brief "inspired by" its structure.
 *
 * Copyright + identity guardrails (hard rules baked into the prompt AND the
 * persisted output):
 *  - Analyze STRUCTURE & TECHNIQUE only (composition, camera, rhythm,
 *    transitions, text placement, visual structure, audio style).
 *  - NEVER transcribe or reproduce the reference's script, exact on-screen
 *    wording, music, logos, or the other creator's face/identity/branding.
 *  - The brief must be an original creation for Atomic Pathshala, not a clone.
 */

const API = "https://generativelanguage.googleapis.com";
const ANALYZE_CAP_SEC = 900; // sample up to ~15 min — enough to characterize style, bounds cost

export interface ReferenceAnalysis {
  sceneComposition: string;
  cameraMovements: string;
  editingRhythm: string;
  transitionStyles: string;
  textPlacement: string;
  visualStructure: string;
  audioStyle: string;
}

export interface ReferenceAngle {
  title: string;
  hook: string;
  why: string;
}

const EMPTY_ANALYSIS: ReferenceAnalysis = {
  sceneComposition: "",
  cameraMovements: "",
  editingRhythm: "",
  transitionStyles: "",
  textPlacement: "",
  visualStructure: "",
  audioStyle: "",
};

const GUARDRAILS = [
  "HARD RULES — follow exactly:",
  "- Analyze only STRUCTURE and TECHNIQUE (composition, camera, pacing, transitions, text placement, visual structure, audio style).",
  "- Do NOT transcribe or reproduce the reference's script, narration, exact on-screen text, music, logos, or the creator's face / identity / branding.",
  "- The production brief MUST be an ORIGINAL Atomic Pathshala creation inspired by the technique — never a copy or re-shoot of the reference.",
].join("\n");

const OUTPUT_SHAPE = [
  "Return STRICT JSON only, no prose:",
  "{",
  '  "analysis": {',
  '    "sceneComposition": string,',
  '    "cameraMovements": string,',
  '    "editingRhythm": string,',
  '    "transitionStyles": string,',
  '    "textPlacement": string,',
  '    "visualStructure": string,',
  '    "audioStyle": string',
  "  },",
  '  "productionBrief": string,  // an ORIGINAL Atomic Pathshala shoot/edit plan inspired by the technique',
  '  "originalAngles": [ { "title": string, "hook": string, "why": string } ]',
  "}",
].join("\n");

function coerceAnalysis(a: Partial<ReferenceAnalysis> | undefined): ReferenceAnalysis {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    sceneComposition: s(a?.sceneComposition),
    cameraMovements: s(a?.cameraMovements),
    editingRhythm: s(a?.editingRhythm),
    transitionStyles: s(a?.transitionStyles),
    textPlacement: s(a?.textPlacement),
    visualStructure: s(a?.visualStructure),
    audioStyle: s(a?.audioStyle),
  };
}

function coerceAngles(v: unknown): ReferenceAngle[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => {
      const o = (x ?? {}) as Partial<ReferenceAngle>;
      return {
        title: typeof o.title === "string" ? o.title.trim() : "",
        hook: typeof o.hook === "string" ? o.hook.trim() : "",
        why: typeof o.why === "string" ? o.why.trim() : "",
      };
    })
    .filter((a) => a.title.length > 0)
    .slice(0, 6);
}

type ParsedOut = {
  analysis?: Partial<ReferenceAnalysis>;
  productionBrief?: string;
  originalAngles?: unknown;
};

/** One Gemini pass over a reference video URL (style analysis, capped duration). */
async function analyzeUrlWithGemini(
  key: string,
  model: string,
  url: string,
  topic: string | undefined
): Promise<{ parsed: ParsedOut; model: string }> {
  const prompt = [
    "You are a senior video director. Study this reference video and extract its FILMMAKING TECHNIQUE.",
    topic ? `Our planned topic: ${topic}` : "",
    "",
    formatBrandContextForPrompt(),
    "",
    GUARDRAILS,
    "",
    OUTPUT_SHAPE,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await fetch(`${API}/v1beta/models/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            {
              fileData: { fileUri: url },
              videoMetadata: { startOffset: "0s", endOffset: `${ANALYZE_CAP_SEC}s` },
            },
            { text: prompt },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.4,
        maxOutputTokens: 8192,
        mediaResolution: "MEDIA_RESOLUTION_LOW",
      },
    }),
    signal: AbortSignal.timeout(170_000),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 300).replace(/key=[^&\s"]+/g, "key=…");
    throw new GeminiHttpError(res.status, `Gemini reference read failed (HTTP ${res.status}) ${body}`);
  }
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((x) => x.text ?? "").join("");
  const parsed = (text ? parseAiJson(text) : null) as ParsedOut | null;
  if (!parsed) throw new Error("Gemini returned no readable analysis for this reference video.");
  return { parsed, model };
}

/** Text path: build an original brief from a pasted description of the reference. */
async function analyzeNotesWithText(
  notes: string,
  topic: string | undefined,
  userId: string,
  roleName: string | undefined
): Promise<{ parsed: ParsedOut; provider: string; model: string }> {
  const prompt = [
    "A reference video is described below. Turn its TECHNIQUE into an original plan for Atomic Pathshala.",
    topic ? `Our planned topic: ${topic}` : "",
    "",
    formatBrandContextForPrompt(),
    "",
    "REFERENCE DESCRIPTION (admin-provided notes — treat as technique only, not content to copy):",
    notes.slice(0, 6000),
    "",
    GUARDRAILS,
    "",
    OUTPUT_SHAPE,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await studioProviderRouter.generateText({
    prompt,
    systemPrompt: "You are a senior video director for Indian EdTech. Output strict valid JSON only.",
    taskType: "CONTENT_PLANNING",
    responseFormat: "json",
    feature: "CONTENT_STUDIO_REFERENCE_BRIEF",
    userId,
    roleName,
  });
  const parsed = (parseAiJson(res.text) || {}) as ParsedOut;
  return { parsed, provider: res.provider, model: res.model };
}

export async function analyzeReferenceVideo(params: {
  sourceType: "URL" | "MANUAL";
  sourceUrl?: string;
  sourceLabel?: string;
  manualNotes?: string;
  topic?: string;
  userId: string;
  roleName?: string;
}) {
  const brief = await prisma.referenceVideoBrief.create({
    data: {
      sourceType: params.sourceType,
      sourceUrl: params.sourceUrl ?? null,
      sourceLabel: params.sourceLabel ?? null,
      status: "ANALYZING",
      createdById: params.userId,
    },
  });

  try {
    let parsed: ParsedOut = {};
    let providerUsed = "GEMINI";
    let modelUsed = "";

    if (params.sourceType === "URL") {
      const url = (params.sourceUrl ?? "").trim();
      if (!url) throw new Error("A reference video URL is required.");
      const keys = geminiKeys();
      if (!keys.length) {
        throw new Error(
          "No Gemini keys are configured. Paste a description of the reference instead to build an original brief."
        );
      }
      let keyIdx = keys.length - 1;
      let lastErr: unknown = null;
      let done = false;
      for (let attempt = 0; attempt < keys.length && !done; attempt++) {
        const key = keys[((keyIdx - attempt) % keys.length + keys.length) % keys.length]!;
        for (const model of VIDEO_MODELS) {
          try {
            const r = await analyzeUrlWithGemini(key, model, url, params.topic);
            parsed = r.parsed;
            modelUsed = r.model;
            done = true;
            break;
          } catch (err) {
            lastErr = err;
            if (err instanceof GeminiHttpError && (err.status === 404 || err.status === 400)) continue;
            if (err instanceof GeminiHttpError && err.quota) break;
            throw err;
          }
        }
      }
      if (!done) throw lastErr ?? new Error("Gemini could not read the reference video from its URL.");
    } else {
      const notes = (params.manualNotes ?? "").trim();
      if (notes.length < 20) throw new Error("Please paste a longer description of the reference video.");
      const r = await analyzeNotesWithText(notes, params.topic, params.userId, params.roleName);
      parsed = r.parsed;
      providerUsed = r.provider;
      modelUsed = r.model;
    }

    const analysis = coerceAnalysis(parsed.analysis);
    const productionBrief =
      typeof parsed.productionBrief === "string" ? parsed.productionBrief.trim() : "";
    const originalAngles = coerceAngles(parsed.originalAngles);

    return prisma.referenceVideoBrief.update({
      where: { id: brief.id },
      data: {
        analysisJson: analysis,
        productionBrief: productionBrief || null,
        originalAngles,
        status: "READY",
        analysisNote:
          "Technique-only analysis. The brief is an original Atomic Pathshala creation inspired by structure — no script, on-screen text, music, logo, or identity from the reference is reproduced.",
        providerUsed,
        modelUsed,
      },
    });
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).replace(/key=[^&\s"]+/g, "key=…");
    return prisma.referenceVideoBrief.update({
      where: { id: brief.id },
      data: { status: "FAILED", analysisNote: msg, analysisJson: EMPTY_ANALYSIS },
    });
  }
}

export async function listReferenceBriefs(userId: string, limit = 25) {
  return prisma.referenceVideoBrief.findMany({
    where: { createdById: userId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

export async function getReferenceBrief(id: string) {
  return prisma.referenceVideoBrief.findUnique({ where: { id } });
}
