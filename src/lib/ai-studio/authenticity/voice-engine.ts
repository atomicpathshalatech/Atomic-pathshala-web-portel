import "server-only";
import { parseAiJson } from "@/lib/ai/latex-json";
import { studioProviderRouter } from "../router";
import { CreatorVoiceSample } from "./types";

export interface AnalyzedCreatorVoiceResult {
  preferredLanguage: string;
  hindiEnglishRatio: string;
  romanHindiPreference: boolean;
  sentenceLength: string;
  formality: string;
  conversationalLevel: string;
  humor: string;
  teachingTone: string;
  marketingTone: string;
  preferredVocabulary: string[];
  avoidedVocabulary: string[];
  ctaStyle: string;
  emojiUsage: string;
  formattingPreference: string;
  commonExpressions: string[];
  writingRhythm: string;
  summary: string;
  provider: string;
  model: string;
}

export async function analyzeCreatorVoiceSamples(params: {
  profileName: string;
  samples: CreatorVoiceSample[];
  userId: string;
  roleName?: string;
}): Promise<AnalyzedCreatorVoiceResult> {
  const sampleBlock = params.samples
    .slice(0, 12)
    .map(
      (s, i) =>
        `--- SAMPLE ${i + 1} (${s.category}: ${s.title}) ---\n${s.content.slice(0, 2500)}`
    )
    .join("\n\n");

  const prompt = [
    `Analyze the writing and communication style of "${params.profileName}" from the real samples below.`,
    "Extract an accurate, reusable Creator Voice Profile that preserves their authentic tone without exaggerating signature phrases.",
    "",
    sampleBlock,
    "",
    "Return strict JSON:",
    "{",
    '  "preferredLanguage": "English | Hindi | Hinglish – Roman Script | Hinglish – English Script Only | Hindi – Devanagari | English + Hinglish Mixed",',
    '  "hindiEnglishRatio": "e.g. 40% Hindi / 60% English",',
    '  "romanHindiPreference": true,',
    '  "sentenceLength": "string",',
    '  "formality": "string",',
    '  "conversationalLevel": "Low | Medium | High",',
    '  "humor": "string",',
    '  "teachingTone": "string",',
    '  "marketingTone": "string",',
    '  "preferredVocabulary": ["string"],',
    '  "avoidedVocabulary": ["string"],',
    '  "ctaStyle": "string",',
    '  "emojiUsage": "string",',
    '  "formattingPreference": "string",',
    '  "commonExpressions": ["string"],',
    '  "writingRhythm": "string",',
    '  "summary": "2-3 sentence editorial summary of this creator voice"',
    "}",
  ].join("\n");

  const aiRes = await studioProviderRouter.generateText({
    prompt,
    systemPrompt:
      "You are an editorial voice analyst. Extract objective communication patterns from real creator samples in strict JSON.",
    taskType: "TOPIC_ANALYSIS",
    responseFormat: "json",
    temperature: 0.3,
    feature: "CONTENT_STUDIO_AUTHENTICITY_VOICE_ANALYZE",
    userId: params.userId,
    roleName: params.roleName,
  });

  const parsed = (parseAiJson(aiRes.text) || {}) as Record<string, unknown>;
  const arr = (v: unknown) =>
    Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 20) : [];

  return {
    preferredLanguage: String(parsed.preferredLanguage || "Hinglish – English Script Only"),
    hindiEnglishRatio: String(parsed.hindiEnglishRatio || "40% Hindi / 60% English"),
    romanHindiPreference: Boolean(parsed.romanHindiPreference ?? true),
    sentenceLength: String(parsed.sentenceLength || "Varied"),
    formality: String(parsed.formality || "Semi-Formal & Approachable"),
    conversationalLevel: String(parsed.conversationalLevel || "High"),
    humor: String(parsed.humor || "Subtle & Relatable"),
    teachingTone: String(parsed.teachingTone || "Concept-First & Direct"),
    marketingTone: String(parsed.marketingTone || "Authentic & Value-Led"),
    preferredVocabulary: arr(parsed.preferredVocabulary),
    avoidedVocabulary: arr(parsed.avoidedVocabulary),
    ctaStyle: String(parsed.ctaStyle || "Clear, helpful, non-pushy"),
    emojiUsage: String(parsed.emojiUsage || "Minimal & Purposeful"),
    formattingPreference: String(parsed.formattingPreference || "Clean short paragraphs"),
    commonExpressions: arr(parsed.commonExpressions),
    writingRhythm: String(parsed.writingRhythm || "Direct opening, clear explanation, grounded close"),
    summary: String(parsed.summary || "Creator voice profile analyzed from provided samples."),
    provider: aiRes.provider,
    model: aiRes.model,
  };
}
