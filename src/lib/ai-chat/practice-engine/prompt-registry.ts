/**
 * Controlled Prompt Version Management & Rollback Registry (Phase 9.2).
 * Every generation request records exact versions for system, user, translation,
 * and schema layers. Rollback is supported via ATOMIC_PROMPT_VERSION env var
 * or explicit request override without silent production drift.
 */

export interface PromptVersionBundle {
  promptVersion: string;
  systemPromptVersion: string;
  userPromptVersion: string;
  translationPromptVersion: string;
  schemaVersion: string;
  systemInstruction: string;
  translationSystemInstruction: string;
}

const SYSTEM_INSTRUCTION_V2 =
  "You are an expert NEET/JEE academic question generator for Atomic Pathshala. Output ONLY valid JSON matching the exact schema requested by the user message. No markdown, no headings, no code fences, no commentary before or after the JSON. Follow the latest NCERT and NTA NEET/JEE syllabus. Never invent fake facts or fabricate PYQ years; generate original exam-standard questions instead.";

const SYSTEM_INSTRUCTION_V1_LEGACY =
  "You are a NEET question generator for Atomic Pathshala. You output ONLY valid JSON matching the exact schema requested by the user message. No markdown, no headings, no code fences, no commentary before or after the JSON. Follow the latest NCERT and NTA NEET syllabus. Never invent fake facts. Never fabricate PYQs; generate original NEET-standard practice questions instead.";

const TRANSLATION_SYSTEM_V2 =
  "You are a NEET/JEE bilingual NCERT science translator. Preserve all numerical values, units, chemical formulas, mathematical expressions, scientific symbols, and negation polarity (NOT/EXCEPT/INCORRECT). Output strict JSON only.";

export const PROMPT_BUNDLES: Record<string, PromptVersionBundle> = {
  "v3.1-global-bilingual": {
    promptVersion: "v3.1-global-bilingual",
    systemPromptVersion: "sys-v2.0",
    userPromptVersion: "user-v3.1",
    translationPromptVersion: "tr-v2.0",
    schemaVersion: "schema-v2.0",
    systemInstruction: SYSTEM_INSTRUCTION_V2,
    translationSystemInstruction: TRANSLATION_SYSTEM_V2,
  },
  "v3.0-strict-bilingual-contract": {
    promptVersion: "v3.0-strict-bilingual-contract",
    systemPromptVersion: "sys-v1.0",
    userPromptVersion: "user-v3.0",
    translationPromptVersion: "tr-v1.0",
    schemaVersion: "schema-v1.0",
    systemInstruction: SYSTEM_INSTRUCTION_V1_LEGACY,
    translationSystemInstruction: TRANSLATION_SYSTEM_V2,
  },
};

export const ACTIVE_PROMPT_VERSION = "v3.1-global-bilingual";

export function resolvePromptBundle(requestedVersion?: string | null): PromptVersionBundle {
  const envVersion = process.env.ATOMIC_PROMPT_VERSION?.trim();
  const candidate = requestedVersion?.trim() || envVersion || ACTIVE_PROMPT_VERSION;
  return PROMPT_BUNDLES[candidate] ?? PROMPT_BUNDLES[ACTIVE_PROMPT_VERSION]!;
}

export function listPromptVersions() {
  return Object.values(PROMPT_BUNDLES).map((b) => ({
    promptVersion: b.promptVersion,
    systemPromptVersion: b.systemPromptVersion,
    userPromptVersion: b.userPromptVersion,
    translationPromptVersion: b.translationPromptVersion,
    schemaVersion: b.schemaVersion,
    isActive: b.promptVersion === (process.env.ATOMIC_PROMPT_VERSION?.trim() || ACTIVE_PROMPT_VERSION),
  }));
}
