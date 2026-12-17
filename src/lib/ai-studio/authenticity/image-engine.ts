import "server-only";
import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI, { toFile } from "openai";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { parseAiJson } from "@/lib/ai/latex-json";
import { readGeminiKeys } from "@/lib/ai/gemini-models";
import { assertStudioBudget, recordStudioUsage } from "../budget";
import { resolveProviderChain, studioProviderRouter } from "../router";
import { persistGeneratedStudioAsset } from "../storage";
import { StudioProviderError } from "../types";
import { ensureDefaultBrandStyleProfile } from "./brand-defaults";
import {
  IMAGE_REFINEMENT_ACTIONS,
  ImageAnalysisFullResult,
  ImageAnalysisReport,
  ImageMetadataInspection,
  ImageRefinementActionId,
  ThumbnailQualityReport,
} from "./types";

function cleanEnvKey(envKeyRef: string): string | null {
  const raw = process.env[envKeyRef];
  if (!raw) return null;
  let k = raw.trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k.length > 0 ? k : null;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function inspectImageMetadata(buffer: Buffer, mimeType: string): ImageMetadataInspection {
  let width: number | null = null;
  let height: number | null = null;
  let format = mimeType.split("/")[1]?.toUpperCase() || "UNKNOWN";
  let hasExif = false;
  let hasXmpOrPngText = false;
  const softwareOrCreatorTags: string[] = [];

  try {
    // PNG signature: 89 50 4E 47 0D 0A 1A 0A
    if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      format = "PNG";
      width = buffer.readUInt32BE(16);
      height = buffer.readUInt32BE(20);

      let offset = 8;
      while (offset + 8 <= buffer.length) {
        const chunkLen = buffer.readUInt32BE(offset);
        const chunkType = buffer.toString("ascii", offset + 4, offset + 8);
        if (chunkType === "tEXt" || chunkType === "iTXt" || chunkType === "zTXt") {
          hasXmpOrPngText = true;
          const chunkData = buffer
            .subarray(offset + 8, Math.min(buffer.length, offset + 8 + Math.min(chunkLen, 512)))
            .toString("utf8")
            .replace(/\0+/g, ": ")
            .trim();
          if (chunkData) {
            softwareOrCreatorTags.push(chunkData.slice(0, 120));
          }
        }
        if (chunkType === "eXIf") {
          hasExif = true;
        }
        if (chunkType === "IEND") break;
        offset += 12 + chunkLen;
      }
    } else if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
      // JPEG
      format = "JPEG";
      let offset = 2;
      while (offset + 4 < buffer.length) {
        if (buffer[offset] !== 0xff) break;
        const marker = buffer[offset + 1]!;
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = buffer.readUInt16BE(offset + 2);
        if (marker === 0xe1) {
          const header = buffer.subarray(offset + 4, Math.min(buffer.length, offset + 32)).toString("ascii");
          if (header.startsWith("Exif")) hasExif = true;
          if (header.includes("http://ns.adobe.com/xap")) hasXmpOrPngText = true;
        }
        if ((marker === 0xc0 || marker === 0xc2) && offset + 9 < buffer.length) {
          height = buffer.readUInt16BE(offset + 5);
          width = buffer.readUInt16BE(offset + 7);
        }
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    } else if (buffer.length >= 30 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
      format = "WEBP";
      const chunk = buffer.toString("ascii", 12, 16);
      if (chunk === "VP8X" && buffer.length >= 30) {
        width = 1 + (buffer[24]! | (buffer[25]! << 8) | (buffer[26]! << 16));
        height = 1 + (buffer[27]! | (buffer[28]! << 8) | (buffer[29]! << 16));
      }
    }
  } catch {
    // Safe fallback if binary headers are non-standard
  }

  let aspectRatio: string | null = null;
  if (width && height && width > 0 && height > 0) {
    const d = gcd(width, height);
    aspectRatio = `${width / d}:${height / d}`;
  }

  const provenanceNote =
    softwareOrCreatorTags.length > 0 || hasExif || hasXmpOrPngText
      ? "Embedded metadata headers were detected and preserved for workflow awareness. Metadata alone does not verify or alter image origin."
      : "No embedded EXIF, XMP, or creator text metadata was found in this image file.";

  return {
    format,
    mimeType,
    sizeBytes: buffer.byteLength,
    width,
    height,
    aspectRatio,
    hasExif,
    hasXmpOrPngText,
    softwareOrCreatorTags: softwareOrCreatorTags.slice(0, 6),
    provenanceNote,
  };
}

async function invokeVisionAnalysis(params: {
  imageBuffer: Buffer;
  mimeType: string;
  prompt: string;
  systemPrompt: string;
  userId: string;
  roleName?: string;
  preferredProvider?: string;
}): Promise<{ text: string; provider: string; model: string }> {
  await assertStudioBudget({ userId: params.userId, roleName: params.roleName });

  const chain = await resolveProviderChain("TEXT", params.preferredProvider, undefined, "GENERAL");
  const visionChain = chain.filter((c) => c.provider === "GEMINI" || c.provider === "OPENAI");
  const candidates = visionChain.length > 0 ? visionChain : chain;
  const base64 = params.imageBuffer.toString("base64");

  let lastErr: unknown;
  for (const cfg of candidates) {
    const start = Date.now();
    try {
      if (cfg.provider === "GEMINI") {
        const key = cleanEnvKey(cfg.envKeyRef) || readGeminiKeys()[0];
        if (!key) throw new StudioProviderError("Missing Gemini key", "NOT_CONFIGURED", "GEMINI", true);
        const genAI = new GoogleGenerativeAI(key);
        const model = genAI.getGenerativeModel({
          model: cfg.modelId,
          systemInstruction: params.systemPrompt,
          generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
        });
        const res = await model.generateContent([
          { text: params.prompt },
          { inlineData: { data: base64, mimeType: params.mimeType } },
        ]);
        const text = res.response.text();
        await recordStudioUsage({
          feature: "CONTENT_STUDIO_AUTHENTICITY_IMAGE_ANALYZE",
          provider: "GEMINI",
          model: cfg.modelId,
          modality: "TEXT",
          userId: params.userId,
          inputTokens: res.response.usageMetadata?.promptTokenCount ?? 1200,
          outputTokens: res.response.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
          durationMs: Date.now() - start,
          costUsd: null,
          ok: true,
        });
        return { text, provider: "GEMINI", model: cfg.modelId };
      }

      if (cfg.provider === "OPENAI") {
        const apiKey = cleanEnvKey(cfg.envKeyRef);
        if (!apiKey) throw new StudioProviderError("Missing OpenAI key", "NOT_CONFIGURED", "OPENAI", true);
        const client = new OpenAI({ apiKey });
        const completion = await client.chat.completions.create({
          model: cfg.modelId.includes("gpt-4") ? cfg.modelId : "gpt-4o",
          response_format: { type: "json_object" },
          temperature: 0.3,
          messages: [
            { role: "system", content: params.systemPrompt },
            {
              role: "user",
              content: [
                { type: "text", text: params.prompt },
                { type: "image_url", image_url: { url: `data:${params.mimeType};base64,${base64}` } },
              ],
            },
          ],
        });
        const text = completion.choices[0]?.message?.content ?? "{}";
        await recordStudioUsage({
          feature: "CONTENT_STUDIO_AUTHENTICITY_IMAGE_ANALYZE",
          provider: "OPENAI",
          model: cfg.modelId,
          modality: "TEXT",
          userId: params.userId,
          inputTokens: completion.usage?.prompt_tokens ?? 1200,
          outputTokens: completion.usage?.completion_tokens ?? Math.ceil(text.length / 4),
          durationMs: Date.now() - start,
          costUsd: null,
          ok: true,
        });
        return { text, provider: "OPENAI", model: cfg.modelId };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("No vision-capable AI provider configured.");
}

function clamp(n: unknown, fallback = 70): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export async function analyzeImageAndThumbnail(params: {
  imageBuffer: Buffer;
  mimeType: string;
  topic?: string;
  subject?: string;
  isThumbnail?: boolean;
  userId: string;
  roleName?: string;
  preferredProvider?: string;
}): Promise<ImageAnalysisFullResult> {
  const metadata = inspectImageMetadata(params.imageBuffer, params.mimeType);
  const brand = await ensureDefaultBrandStyleProfile(params.userId);

  const prompt = [
    `Analyze this ${params.isThumbnail ? "YouTube/educational thumbnail" : "educational/marketing image"} for ${brand.brandName} (${brand.tagline || "Learn • Explore • Excel"}).`,
    params.topic ? `Topic: ${params.topic}` : "",
    params.subject ? `Subject: ${params.subject} (Brand subject colors: Chemistry=Green, Physics=Blue, Biology=Purple; Primary Brand Blue=#0050cb)` : "",
    "",
    "Perform a detailed visual & design analysis BEFORE any edits are made.",
    "IMPORTANT: Every score MUST be an integer from 0 to 100 (e.g. 72, 85, 91 — NEVER use a 0-10 scale).",
    "Never claim any thumbnail is guaranteed to achieve a specific CTR. Never claim or imply the image will avoid any AI-content label — that is not something you assess.",
    "Flag any MISLEADING visual claims — text or imagery that overpromises (e.g. 'Rank 1 guaranteed', '100% selection', fake badges/ratings).",
    "",
    "Return strict JSON:",
    "{",
    '  "analysis": {',
    '    "mainSubject": "string",',
    '    "backgroundDescription": "string",',
    '    "detectedText": ["string"],',
    '    "colorPalette": ["#hex or color name"],',
    '    "layoutSummary": "string",',
    '    "subjectPlacement": "string",',
    '    "lightingAssessment": "string",',
    '    "contrastAssessment": "string",',
    '    "typographyAssessment": "string",',
    '    "visualHierarchyAssessment": "string",',
    '    "negativeSpaceAssessment": "string",',
    '    "brandingAssessment": "string",',
    '    "compositionProblems": ["string"],',
    '    "mobileReadabilityNotes": "string",',
    '    "unnecessaryDecorativeElements": ["string"],',
    '    "genericVisualElements": ["string"],',
    '    "designInconsistencies": ["string"],',
    '    "misleadingVisualClaims": ["string"]',
    "  },",
    '  "thumbnailQualityReport": {',
    '    "overallScore": 0,',
    '    "scores": {',
    '      "originality": { "score": 0, "reason": "string" },',
    '      "mobileReadability": { "score": 0, "reason": "string" },',
    '      "visualHierarchy": { "score": 0, "reason": "string" },',
    '      "contrast": { "score": 0, "reason": "string" },',
    '      "topicClarity": { "score": 0, "reason": "string" },',
    '      "composition": { "score": 0, "reason": "string" },',
    '      "brandConsistency": { "score": 0, "reason": "string" },',
    '      "creativeQuality": { "score": 0, "reason": "string" }',
    "    },",
    '    "actionableSuggestions": ["string"],',
    '    "excessiveTextWarning": false,',
    '    "clutterWarning": false,',
    '    "repetitiveTemplateWarning": false,',
    '    "misleadingClaimWarning": false',
    "  }",
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const visionRes = await invokeVisionAnalysis({
    imageBuffer: params.imageBuffer,
    mimeType: params.mimeType,
    prompt,
    systemPrompt: "You are a senior Creative Director & Visual Designer for Indian EdTech. Output strict valid JSON.",
    userId: params.userId,
    roleName: params.roleName,
    preferredProvider: params.preferredProvider,
  });

  const parsed = (parseAiJson(visionRes.text) || {}) as {
    analysis?: Partial<ImageAnalysisReport>;
    thumbnailQualityReport?: {
      overallScore?: number;
      scores?: Record<string, { score?: number; reason?: string }>;
      actionableSuggestions?: string[];
      excessiveTextWarning?: boolean;
      clutterWarning?: boolean;
    };
  };

  const a = parsed.analysis || {};
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);

  const analysis: ImageAnalysisReport = {
    mainSubject: a.mainSubject || "Primary visual subject",
    backgroundDescription: a.backgroundDescription || "Background layer",
    detectedText: arr(a.detectedText),
    colorPalette: arr(a.colorPalette),
    layoutSummary: a.layoutSummary || "Standard layout",
    subjectPlacement: a.subjectPlacement || "Centered/side placement",
    lightingAssessment: a.lightingAssessment || "Standard lighting",
    contrastAssessment: a.contrastAssessment || "Moderate contrast",
    typographyAssessment: a.typographyAssessment || "Standard typography",
    visualHierarchyAssessment: a.visualHierarchyAssessment || "Needs clear focal hierarchy",
    negativeSpaceAssessment: a.negativeSpaceAssessment || "Balanced negative space",
    brandingAssessment: a.brandingAssessment || "Check Atomic Pathshala brand alignment",
    compositionProblems: arr(a.compositionProblems),
    mobileReadabilityNotes: a.mobileReadabilityNotes || "Verify text legibility at small mobile sizes",
    unnecessaryDecorativeElements: arr(a.unnecessaryDecorativeElements),
    genericVisualElements: arr(a.genericVisualElements),
    designInconsistencies: arr(a.designInconsistencies),
    misleadingVisualClaims: arr(a.misleadingVisualClaims),
  };

  const qr = parsed.thumbnailQualityReport || {};
  const sc = qr.scores || {};
  const rawNums = [
    qr.overallScore,
    ...Object.values(sc).map((v) => v?.score),
  ]
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v > 0);
  // If the LLM returned a 1-10 scale across all fields, normalize to 0-100
  const scaleMultiplier = rawNums.length > 0 && rawNums.every((v) => v <= 10) ? 10 : 1;

  const scoreItem = (k: string, defReason: string) => ({
    score: clamp(Number(sc[k]?.score) * scaleMultiplier, 72),
    reason: sc[k]?.reason || defReason,
  });

  const scores = {
    originality: scoreItem("originality", "Evaluated for distinctiveness vs generic/templated design."),
    mobileReadability: scoreItem("mobileReadability", "Evaluated for small-screen legibility."),
    visualHierarchy: scoreItem("visualHierarchy", "Evaluated for focal point clarity."),
    contrast: scoreItem("contrast", "Evaluated for foreground-background separation."),
    topicClarity: scoreItem("topicClarity", "Evaluated for immediate subject/topic recognition."),
    composition: scoreItem("composition", "Evaluated for balance and framing."),
    brandConsistency: scoreItem("brandConsistency", "Evaluated against Atomic Pathshala visual identity."),
    creativeQuality: scoreItem("creativeQuality", "Evaluated for polish and originality."),
  };
  const avg = Math.round(
    Object.values(scores).reduce((acc, s) => acc + s.score, 0) / Object.values(scores).length
  );

  const thumbnailQualityReport: ThumbnailQualityReport = {
    overallScore: clamp(Number(qr.overallScore) * scaleMultiplier, avg),
    disclaimer:
      "Quality scores reflect visual design, originality, contrast, hierarchy, and mobile readability criteria. No specific CTR or view outcome is guaranteed, and this does not assess or influence any AI-content label.",
    scores,
    actionableSuggestions: arr(qr.actionableSuggestions),
    excessiveTextWarning: Boolean(qr.excessiveTextWarning),
    clutterWarning: Boolean(qr.clutterWarning),
    repetitiveTemplateWarning: Boolean(
      (qr as { repetitiveTemplateWarning?: unknown }).repetitiveTemplateWarning
    ),
    misleadingClaimWarning: Boolean(
      (qr as { misleadingClaimWarning?: unknown }).misleadingClaimWarning
    ) || analysis.misleadingVisualClaims.length > 0,
  };

  return {
    analysis,
    thumbnailQualityReport,
    metadata,
    provider: visionRes.provider,
    model: visionRes.model,
  };
}

export async function refineImageWithStudio(params: {
  sourceImageBuffer?: Buffer;
  sourceMimeType?: string;
  analysis?: ImageAnalysisReport;
  actions: ImageRefinementActionId[];
  preserveTemplate: boolean;
  requestedModifications?: string;
  topic?: string;
  subject?: string;
  headlineText?: string;
  variationCount?: number;
  aspectRatio?: "16:9" | "1:1" | "9:16";
  preferredProvider?: string;
  userId: string;
  roleName?: string;
}): Promise<{
  refinedAssets: Array<{ id: string; url: string; label: string; provider: string; model: string }>;
  primaryBuffer?: Buffer;
  primaryMimeType?: string;
  promptUsed: string;
}> {
  const brand = await ensureDefaultBrandStyleProfile(params.userId);
  const actionLabels = params.actions
    .map((id) => IMAGE_REFINEMENT_ACTIONS.find((a) => a.id === id)?.label || id)
    .join(", ");

  const subjectColorHint =
    params.subject?.toLowerCase().includes("chem")
      ? "Chemistry accent: Emerald Green (#16a34a)"
      : params.subject?.toLowerCase().includes("phys")
        ? "Physics accent: Electric Blue (#0284c7)"
        : params.subject?.toLowerCase().includes("bio")
          ? "Biology accent: Royal Purple (#9333ea)"
          : "Brand Primary Blue (#0050cb) with crisp white typography";

  const templateRule = params.preserveTemplate
    ? "STRICT TEMPLATE PRESERVATION: Keep the exact layout, typography structure, subject position, text position, logo position, and overall template identical. ONLY modify the explicitly requested visual elements (such as color palette, background color, accent color, text color, contrast, and lighting)."
    : "CREATIVE DESIGN REFINEMENT: Improve composition, subject separation, lighting, color grading, typography hierarchy, and mobile readability while preserving the core concept, subject identity, and educational message.";

  const basePrompt = [
    `Refine this educational creative/thumbnail for ${brand.brandName} (${brand.tagline || "Learn • Explore • Excel"}).`,
    params.topic ? `Topic: ${params.topic}` : "",
    params.headlineText ? `Headline Text to preserve cleanly: "${params.headlineText}"` : "",
    `Subject Visual Guide: ${subjectColorHint}.`,
    actionLabels ? `Refinement Goals: ${actionLabels}.` : "",
    templateRule,
    params.analysis
      ? `Current Image Context: Main subject=${params.analysis.mainSubject}; Layout=${params.analysis.layoutSummary}; Problems to fix=${params.analysis.compositionProblems.slice(0, 3).join("; ")}`
      : "",
    params.requestedModifications ? `Specific User Instructions: ${params.requestedModifications}` : "",
    "Ensure high contrast, zero visual clutter, clean studio lighting, and mobile-first readability. No garbled or gibberish text.",
  ]
    .filter(Boolean)
    .join(" ");

  const count = Math.min(3, Math.max(1, params.variationCount ?? 1));
  const size =
    params.aspectRatio === "9:16"
      ? "1024x1792"
      : params.aspectRatio === "1:1"
        ? "1024x1024"
        : "1792x1024";

  const refinedAssets: Array<{ id: string; url: string; label: string; provider: string; model: string }> = [];
  let primaryBuffer: Buffer | undefined;
  let primaryMimeType: string | undefined;

  for (let i = 0; i < count; i++) {
    const variationPrompt =
      count > 1
        ? `${basePrompt} Creative Variation #${i + 1}: explore a distinct lighting/color emphasis while staying on-brand.`
        : basePrompt;

    // 1) Try OpenAI gpt-image-1 image-to-image edit if sourceImageBuffer & OPENAI_API_KEY exist
    let imgBuffer: Buffer | null = null;
    let imgMime = "image/png";
    let usedProvider = "OPENAI";
    let usedModel = "gpt-image-1";

    const openaiKey = cleanEnvKey("OPENAI_API_KEY");
    if (
      params.sourceImageBuffer &&
      openaiKey &&
      (!params.preferredProvider || params.preferredProvider === "OPENAI")
    ) {
      try {
        const client = new OpenAI({ apiKey: openaiKey });
        const imgFile = await toFile(
          params.sourceImageBuffer,
          "source.png",
          { type: params.sourceMimeType || "image/png" }
        );
        const editRes = await client.images.edit({
          model: "gpt-image-1",
          image: imgFile,
          prompt: variationPrompt.slice(0, 3800),
          size: params.aspectRatio === "9:16" ? "1024x1536" : params.aspectRatio === "1:1" ? "1024x1024" : "1536x1024",
        });
        const b64 = editRes.data?.[0]?.b64_json;
        if (b64) {
          imgBuffer = Buffer.from(b64, "base64");
          imgMime = "image/png";
          usedProvider = "OPENAI";
          usedModel = "gpt-image-1";
        }
      } catch {
        // Fall through to Gemini / Router / Canvas Studio enhancement
      }
    }

    // 2) Try Gemini native image-to-image editing
    const geminiKey = cleanEnvKey("GEMINI_API_KEY") || readGeminiKeys()[0];
    if (
      !imgBuffer &&
      params.sourceImageBuffer &&
      geminiKey &&
      (!params.preferredProvider || params.preferredProvider === "GEMINI")
    ) {
      for (const geminiImageModel of ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"]) {
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${geminiImageModel}:generateContent?key=${encodeURIComponent(
              geminiKey
            )}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      { text: variationPrompt },
                      {
                        inlineData: {
                          data: params.sourceImageBuffer.toString("base64"),
                          mimeType: params.sourceMimeType || "image/png",
                        },
                      },
                    ],
                  },
                ],
                generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
              }),
              signal: AbortSignal.timeout(25000),
            }
          );
          if (res.ok) {
            const json = (await res.json()) as {
              candidates?: Array<{
                content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
              }>;
            };
            const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
            if (inline?.data) {
              imgBuffer = Buffer.from(inline.data, "base64");
              imgMime = inline.mimeType || "image/png";
              usedProvider = "GEMINI";
              usedModel = geminiImageModel;
              break;
            }
          }
        } catch {
          // Try next Gemini image model or fall through
        }
      }
    }

    // 3) Try studioProviderRouter.generateImage (DALL-E 3 / Imagen 3)
    if (!imgBuffer) {
      try {
        const gen = await studioProviderRouter.generateImage({
          prompt: variationPrompt.slice(0, 3800),
          size,
          quality: "hd",
          preferredProvider: params.preferredProvider || undefined,
          feature: "CONTENT_STUDIO_AUTHENTICITY_IMAGE_REFINE",
          userId: params.userId,
          roleName: params.roleName,
        });
        imgBuffer = gen.buffer;
        imgMime = gen.mimeType;
        usedProvider = gen.provider;
        usedModel = gen.model;
      } catch (routerErr) {
        // 4) Deterministic Studio Canvas Enhancement fallback when sourceImageBuffer is available
        if (!params.sourceImageBuffer) {
          throw routerErr;
        }
        const loaded = await loadImage(params.sourceImageBuffer);
        const w = loaded.width || 1280;
        const h = loaded.height || 720;
        const canvas = createCanvas(w, h);
        const ctx = canvas.getContext("2d");

        // Apply subtle contrast, brightness & saturation enhancement
        const boostContrast = params.actions.includes("IMPROVE_CONTRAST") || params.actions.includes("IMPROVE_MOBILE_VISIBILITY");
        const boostColor = params.actions.includes("IMPROVE_COLOR_GRADING") || params.actions.includes("IMPROVE_LIGHTING");
        ctx.filter = `contrast(${boostContrast ? 1.14 : 1.07}) saturate(${boostColor ? 1.16 : 1.08}) brightness(1.03)`;
        ctx.drawImage(loaded, 0, 0, w, h);
        ctx.filter = "none";

        // Subtle dark vignette on left/bottom for text readability if requested
        if (params.actions.includes("IMPROVE_READABILITY") || params.actions.includes("REDUCE_CLUTTER")) {
          const grad = ctx.createLinearGradient(0, 0, w * 0.55, 0);
          grad.addColorStop(0, "rgba(0, 10, 30, 0.28)");
          grad.addColorStop(1, "rgba(0, 10, 30, 0)");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
        }

        // Atomic Pathshala brand accent strip if brand consistency requested (and not strict template)
        if (!params.preserveTemplate && (params.actions.includes("IMPROVE_BRAND_CONSISTENCY") || params.actions.includes("ADD_BRAND_ELEMENTS"))) {
          const accent =
            params.subject?.toLowerCase().includes("chem")
              ? "#16a34a"
              : params.subject?.toLowerCase().includes("bio")
                ? "#9333ea"
                : "#0050cb";
          ctx.fillStyle = accent;
          ctx.fillRect(0, h - Math.max(6, Math.round(h * 0.012)), w, Math.max(6, Math.round(h * 0.012)));
        }

        imgBuffer = canvas.toBuffer("image/png");
        imgMime = "image/png";
        usedProvider = "CANVAS_STUDIO";
        usedModel = "local-enhancement";
      }
    }

    const { generatedAsset } = await persistGeneratedStudioAsset({
      userId: params.userId,
      assetType: "THUMBNAIL",
      buffer: imgBuffer,
      filename: `refined-${Date.now()}-v${i + 1}.png`,
      mimeType: imgMime,
      title: count > 1 ? `Refined Variation ${i + 1}` : "Refined Creative",
      prompt: variationPrompt,
      provider: usedProvider,
      model: usedModel,
    });

    if (i === 0) {
      primaryBuffer = imgBuffer;
      primaryMimeType = imgMime;
    }

    refinedAssets.push({
      id: generatedAsset.id,
      url: generatedAsset.publicUrl || `/api/files/${generatedAsset.fileAssetId}/open`,
      label: count > 1 ? `Variation ${i + 1}` : "Refined Output",
      provider: usedProvider,
      model: usedModel,
    });
  }

  return { refinedAssets, primaryBuffer, primaryMimeType, promptUsed: basePrompt };
}
