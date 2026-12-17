import "server-only";
import { studioProviderRouter } from "../router";
import { parseAiJson } from "@/lib/ai/latex-json";
import { applyPronunciationDictionary, PronunciationRuleInput } from "./pronunciation";

export type SpeechSuggestionType =
  | "PAUSE"
  | "EMPHASIS"
  | "PRONUNCIATION"
  | "LONG_SENTENCE"
  | "UNNATURAL";

export interface SpeechSuggestion {
  type: SpeechSuggestionType;
  excerpt: string;
  suggestion: string;
  reason: string;
}

export interface NaturalSpeechResult {
  originalText: string;
  preparedText: string;
  suggestions: SpeechSuggestion[];
  provider?: string;
  model?: string;
}

/**
 * Natural Speech Preparation Layer (Prompt 02 §5).
 * Applies the pronunciation dictionary, then uses the AI to IDENTIFY issues and
 * add light punctuation / pauses only — it must NOT rewrite the approved script
 * or alter scientific meaning. The caller previews this before generating.
 */
export async function prepareNaturalSpeech(params: {
  text: string;
  language?: string;
  rules?: PronunciationRuleInput[];
  userId: string;
  roleName?: string;
  projectId?: string;
}): Promise<NaturalSpeechResult> {
  const dictApplied = applyPronunciationDictionary(params.text, params.rules ?? []);

  const prompt = [
    "You prepare an approved script for text-to-speech. You MUST preserve every",
    "word's meaning and all scientific/technical terms. You may ONLY add light",
    "punctuation (commas, full stops, ellipses for pauses) and paragraph breaks to",
    "make delivery natural. Do NOT paraphrase, summarize, translate, or add/remove",
    "ideas. Do NOT change the pronunciation of scientific terms.",
    "",
    `Language context: ${params.language || "Hinglish / Hindi / English (Indian educational)"}.`,
    "",
    "Return strict JSON:",
    "{",
    '  "preparedText": string,  // same words + light punctuation/pauses only',
    '  "suggestions": [{ "type": "PAUSE"|"EMPHASIS"|"PRONUNCIATION"|"LONG_SENTENCE"|"UNNATURAL",',
    '                    "excerpt": string, "suggestion": string, "reason": string }]',
    "}",
    "",
    "SCRIPT:",
    dictApplied,
  ].join("\n");

  try {
    const res = await studioProviderRouter.generateText({
      prompt,
      systemPrompt:
        "You are a careful TTS speech-prep editor for an Indian EdTech brand. Output strict valid JSON. Never rewrite meaning.",
      taskType: "SUMMARIZATION",
      responseFormat: "json",
      feature: "VOICE_NATURAL_SPEECH_PREP",
      userId: params.userId,
      roleName: params.roleName,
      projectId: params.projectId,
    });
    const parsed = parseAiJson(res.text) as
      | { preparedText?: string; suggestions?: SpeechSuggestion[] }
      | null;
    return {
      originalText: params.text,
      preparedText: parsed?.preparedText?.trim() || dictApplied,
      suggestions: Array.isArray(parsed?.suggestions) ? parsed!.suggestions : [],
      provider: res.provider,
      model: res.model,
    };
  } catch {
    // Never block generation on the prep layer — fall back to dictionary-applied text.
    return { originalText: params.text, preparedText: dictApplied, suggestions: [] };
  }
}
