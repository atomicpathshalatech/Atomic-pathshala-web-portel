import { parseAiJson } from "@/lib/ai/latex-json";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { balanceLatexDelimiters } from "@/lib/questions/academic-solution-validator";
import { executeGeminiInteractive } from "@/lib/questions/gemini-engine";
import { geminiKeyManager, type CostEstimateResult } from "@/lib/ai/gemini-key-manager";

export type TranslationStatusV2 = "VERIFIED" | "NEEDS_REVIEW" | "INVALID";

export interface TerminologyEntry {
  term_en: string;
  term_hi: string;
  source: string;
}

export interface SemanticValidationReport {
  is_valid: boolean;
  negation_preserved: boolean;
  qualifiers_preserved: boolean;
  numbers_preserved: boolean;
  notes: string[];
}

export interface StructuralValidationReport {
  is_valid: boolean;
  latex_preserved: boolean;
  formatting_preserved: boolean;
  notes: string[];
}

export interface TranslationV2Output {
  translation_status: TranslationStatusV2;
  subject: "Physics" | "Chemistry" | "Biology" | string;
  class: string | null;
  chapter: string | null;
  source_language: "EN" | "HI";
  target_language: "HI" | "EN";
  original_text: string;
  translated_text: string;
  terminology_used: TerminologyEntry[];
  terminology_warnings: string[];
  semantic_validation: SemanticValidationReport;
  structural_validation: StructuralValidationReport;
  validation_flags: string[];
}

export interface TranslationV2Input {
  text: string;
  subject: "Physics" | "Chemistry" | "Biology" | string;
  classLevel?: string | null;
  chapter?: string | null;
  sourceLanguage?: "EN" | "HI";
  targetLanguage?: "HI" | "EN";
  verifiedNcertGlossary?: string;
}

/**
 * Centralized subject-wise NCERT Hindi terminology dictionary (Section 6).
 * Ensures identical approved Hindi equivalents across DPP, PYQ, Tests, Question Bank, and Atomic Guru.
 */
export const NCERT_TERMINOLOGY_DICTIONARY: Record<
  "Physics" | "Chemistry" | "Biology",
  Array<{ en: string; hi: string }>
> = {
  Physics: [
    { en: "displacement", hi: "विस्थापन" },
    { en: "velocity", hi: "वेग" },
    { en: "acceleration", hi: "त्वरण" },
    { en: "momentum", hi: "संवेग" },
    { en: "force", hi: "बल" },
    { en: "work", hi: "कार्य" },
    { en: "energy", hi: "ऊर्जा" },
    { en: "power", hi: "शक्ति" },
    { en: "frequency", hi: "आवृत्ति" },
    { en: "wavelength", hi: "तरंगदैर्ध्य" },
    { en: "electric field", hi: "विद्युत क्षेत्र" },
    { en: "potential difference", hi: "विभवांतर" },
    { en: "resistance", hi: "प्रतिरोध" },
    { en: "magnetic field", hi: "चुंबकीय क्षेत्र" },
    { en: "kinetic energy", hi: "गतिज ऊर्जा" },
    { en: "potential energy", hi: "स्थितिज ऊर्जा" },
    { en: "torque", hi: "बल आघूर्ण" },
    { en: "angular momentum", hi: "कोणीय संवेग" },
  ],
  Chemistry: [
    { en: "electronegativity", hi: "विद्युतऋणात्मकता" },
    { en: "hybridisation", hi: "संकरण" },
    { en: "hybridization", hi: "संकरण" },
    { en: "oxidation", hi: "ऑक्सीकरण" },
    { en: "reduction", hi: "अपचयन" },
    { en: "equilibrium", hi: "साम्य" },
    { en: "activation energy", hi: "सक्रियण ऊर्जा" },
    { en: "nucleophile", hi: "नाभिकस्नेही" },
    { en: "electrophile", hi: "इलेक्ट्रॉनस्नेही" },
    { en: "resonance", hi: "अनुनाद" },
    { en: "inductive effect", hi: "प्रेरणिक प्रभाव" },
    { en: "coordination compound", hi: "उपसहसंयोजन यौगिक" },
    { en: "chemical bond", hi: "रासायनिक बंध" },
    { en: "enthalpy", hi: "एन्थैल्पी" },
    { en: "entropy", hi: "एन्ट्रॉपी" },
    { en: "catalyst", hi: "उत्प्रेरक" },
  ],
  Biology: [
    { en: "natural selection", hi: "प्राकृतिक वरण" },
    { en: "genetic drift", hi: "आनुवंशिक विचलन" },
    { en: "photosynthesis", hi: "प्रकाश संश्लेषण" },
    { en: "respiration", hi: "श्वसन" },
    { en: "transpiration", hi: "वाष्पोत्सर्जन" },
    { en: "pollination", hi: "परागण" },
    { en: "fertilisation", hi: "निषेचन" },
    { en: "fertilization", hi: "निषेचन" },
    { en: "heredity", hi: "आनुवंशिकता" },
    { en: "evolution", hi: "जैव विकास" },
    { en: "biodiversity", hi: "जैव विविधता" },
    { en: "endoplasmic reticulum", hi: "अंतर्द्रव्यी जालिका" },
    { en: "transcription", hi: "अनुलेखन" },
    { en: "translation", hi: "स्थानांतरण" },
    { en: "homeostasis", hi: "समस्थापन" },
  ],
};

function normalizeSubjectKey(subject: string): "Physics" | "Chemistry" | "Biology" {
  const lower = (subject || "").toLowerCase();
  if (lower.includes("phys")) return "Physics";
  if (lower.includes("chem")) return "Chemistry";
  return "Biology";
}

export function getSubjectTerminologyHints(subject: string, text: string): Array<{ en: string; hi: string }> {
  const key = normalizeSubjectKey(subject);
  const lowerText = (text || "").toLowerCase();
  const matches = NCERT_TERMINOLOGY_DICTIONARY[key].filter((entry) =>
    lowerText.includes(entry.en.toLowerCase())
  );
  return matches.length > 0 ? matches : NCERT_TERMINOLOGY_DICTIONARY[key].slice(0, 8);
}

export const NCERT_TRANSLATION_V2_SYSTEM_PROMPT = `You are the Central Academic Translation Engine of Atomic Pathshala.
You specialize in translating scientific and academic content from English to Hindi for NEET UG, JEE Main, JEE Advanced, and NCERT-based academic preparation in Physics, Chemistry, and Biology.

CORE PRINCIPLE:
EXACT SCIENTIFIC MEANING + NCERT TERMINOLOGY + NATURAL HINDI.
You are an academic scientific translation system, NOT a conversational translator.

STRICT RULES:
1. Preserve exact scientific meaning, question difficulty, logical conditions, numerical values, and option/statement numbering.
2. Use established NCERT Hindi scientific terminology (Devanagari script). Never invent scientific Hindi words or use casual colloquial expressions.
3. Preserve all mathematical expressions, LaTeX ($...$, $$...$$), chemical formulas, reaction arrows, charges, oxidation states, vector notation, Greek symbols, subscripts, superscripts, and SI units UNCHANGED.
4. Pay critical attention to negative and extreme qualifiers: NOT, EXCEPT, INCORRECT, CORRECT, ONLY, ALWAYS, NEVER, LEAST, MOST, MAXIMUM, MINIMUM. Never flip "incorrect" to "correct" or omit negations.
5. Do not add new scientific information or omit any statement.
6. Do not add decorative formatting or Markdown fences.

FINAL OUTPUT CONTRACT:
Return valid machine-readable JSON ONLY (no Markdown fences, no extra prose):
{
  "translation_status": "VERIFIED" | "NEEDS_REVIEW" | "INVALID",
  "subject": "Physics" | "Chemistry" | "Biology",
  "class": "11" | "12" | null,
  "chapter": "Chapter Name or null",
  "source_language": "EN",
  "target_language": "HI",
  "original_text": "...",
  "translated_text": "...",
  "terminology_used": [
    { "term_en": "...", "term_hi": "...", "source": "NCERT_DICTIONARY | NCERT_TEXTBOOK | STANDARD_SCIENTIFIC" }
  ],
  "terminology_warnings": [],
  "semantic_validation": {
    "is_valid": true,
    "negation_preserved": true,
    "qualifiers_preserved": true,
    "numbers_preserved": true,
    "notes": []
  },
  "structural_validation": {
    "is_valid": true,
    "latex_preserved": true,
    "formatting_preserved": true,
    "notes": []
  },
  "validation_flags": []
}`;

export function buildNcertTranslationV2Prompt(input: TranslationV2Input): string {
  const hints = getSubjectTerminologyHints(input.subject, input.text);
  const hintsText = hints.map((h) => `- ${h.en} -> ${h.hi}`).join("\n");

  const lines: string[] = [
    NCERT_TRANSLATION_V2_SYSTEM_PROMPT,
    "",
    `SUBJECT: ${input.subject}`,
    `CLASS: ${input.classLevel ?? "null"}`,
    `CHAPTER: ${input.chapter ?? "null"}`,
    `SOURCE LANGUAGE: ${input.sourceLanguage || "EN"}`,
    `TARGET LANGUAGE: ${input.targetLanguage || "HI"}`,
    "",
    "APPROVED NCERT TERMINOLOGY REFERENCE:",
    hintsText,
  ];

  if (input.verifiedNcertGlossary?.trim()) {
    lines.push("", "VERIFIED NCERT GLOSSARY CONTEXT:", input.verifiedNcertGlossary.trim());
  }

  lines.push("", "ORIGINAL TEXT TO TRANSLATE:", input.text, "", "Return ONLY the JSON object matching the Final Output Contract.");
  return lines.join("\n");
}

function checkNegationAndQualifiers(enText: string, hiText: string): {
  negationPreserved: boolean;
  qualifiersPreserved: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  let negationPreserved = true;
  let qualifiersPreserved = true;

  const hasEnIncorrect = /\b(incorrect|false|wrong|not\s+correct|not\s+true)\b/i.test(enText);
  const hasHiIncorrect = /(गलत|असत्य|सही\s+नहीं|सत्य\s+नहीं)/.test(hiText);
  const hasHiCorrectOnly = /(सही\s+है|सत्य\s+है)/.test(hiText) && !hasHiIncorrect;

  if (hasEnIncorrect && hasHiCorrectOnly) {
    negationPreserved = false;
    notes.push("NEGATION_FLIP: English asks for 'incorrect/false', but Hindi reads as 'सही/सत्य' without negation.");
  }

  const hasEnNot = /\b(not|except)\b/i.test(enText);
  const hasHiNot = /(नहीं|सिवाय|अतिरिक्त|छोड़कर|बना|अलावा)/.test(hiText);
  if (hasEnNot && !hasHiNot) {
    negationPreserved = false;
    notes.push("MISSING_NEGATION: English contains 'not/except' but Hindi lacks a corresponding negative/exclusion marker.");
  }

  if (/\bonly\b/i.test(enText) && !/(केवल|मात्र|ही)/.test(hiText)) {
    qualifiersPreserved = false;
    notes.push("MISSING_QUALIFIER: English contains 'only' but Hindi lacks 'केवल/मात्र'.");
  }

  return { negationPreserved, qualifiersPreserved, notes };
}

function checkNumbersPreserved(enText: string, hiText: string): boolean {
  const enNums = enText.match(/\b\d+(\.\d+)?\b/g) || [];
  const hiNums = hiText.match(/\b\d+(\.\d+)?\b/g) || [];
  if (enNums.length === 0) return true;
  return enNums.every((n) => hiNums.includes(n));
}

/**
 * Validates and normalizes raw translation JSON against Section 7, 8, and 11 rules.
 */
export function validateAndNormalizeTranslationV2(
  raw: unknown,
  input: TranslationV2Input
): TranslationV2Output {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const targetLang = input.targetLanguage || "HI";
  const sourceLang = input.sourceLanguage || "EN";

  const originalText = String(data.original_text || input.text || "").trim();
  const translatedRaw = String(data.translated_text || "").trim();
  const translatedText = balanceLatexDelimiters(normalizeCleanSolution(translatedRaw).trim());

  const flags: string[] = Array.isArray(data.validation_flags)
    ? data.validation_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];
  const termWarnings: string[] = Array.isArray(data.terminology_warnings)
    ? data.terminology_warnings.map((w) => String(w).trim()).filter(Boolean)
    : [];

  const terminologyUsed: TerminologyEntry[] = Array.isArray(data.terminology_used)
    ? data.terminology_used
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
        .map((t) => ({
          term_en: String(t.term_en || "").trim(),
          term_hi: String(t.term_hi || "").trim(),
          source: String(t.source || "STANDARD_SCIENTIFIC").trim(),
        }))
        .filter((t) => t.term_en && t.term_hi)
    : [];

  const enForCheck = sourceLang === "EN" ? originalText : translatedText;
  const hiForCheck = targetLang === "HI" ? translatedText : originalText;

  const negCheck = checkNegationAndQualifiers(enForCheck, hiForCheck);
  const numbersPreserved = checkNumbersPreserved(originalText, translatedText);

  if (!translatedText) {
    flags.push("EMPTY_TRANSLATION: translated_text is empty.");
  }
  if (targetLang === "HI" && translatedText && !/[\u0900-\u097F]/.test(translatedText)) {
    flags.push("MISSING_DEVANAGARI: Hindi translation does not contain Devanagari script.");
  }
  if (!numbersPreserved) {
    flags.push("NUMERICAL_MISMATCH: One or more numerical values were altered or omitted.");
  }
  flags.push(...negCheck.notes);

  const enDollars = (originalText.match(/\$/g) || []).length;
  const hiDollars = (translatedText.match(/\$/g) || []).length;
  const latexPreserved = enDollars === hiDollars && hiDollars % 2 === 0;
  if (!latexPreserved) {
    flags.push("LATEX_MISMATCH: Mathematical $ delimiters differ between original and translated text.");
  }

  const semanticValid = negCheck.negationPreserved && negCheck.qualifiersPreserved && numbersPreserved;
  const structuralValid = latexPreserved && Boolean(translatedText);

  let status: TranslationStatusV2 = "VERIFIED";
  const rawStatus = String(data.translation_status || "").toUpperCase();
  if (rawStatus === "INVALID" || rawStatus === "NEEDS_REVIEW" || rawStatus === "VERIFIED") {
    status = rawStatus as TranslationStatusV2;
  }
  if (!translatedText) {
    status = "INVALID";
  } else if (flags.length > 0 || !semanticValid || !structuralValid) {
    if (status === "VERIFIED") status = "NEEDS_REVIEW";
  }

  return {
    translation_status: status,
    subject: String(data.subject || input.subject || "Biology").trim(),
    class: input.classLevel ?? (data.class ? String(data.class).trim() : null),
    chapter: input.chapter ?? (data.chapter ? String(data.chapter).trim() : null),
    source_language: sourceLang,
    target_language: targetLang,
    original_text: originalText,
    translated_text: translatedText,
    terminology_used: terminologyUsed,
    terminology_warnings: Array.from(new Set(termWarnings)),
    semantic_validation: {
      is_valid: semanticValid,
      negation_preserved: negCheck.negationPreserved,
      qualifiers_preserved: negCheck.qualifiersPreserved,
      numbers_preserved: numbersPreserved,
      notes: negCheck.notes,
    },
    structural_validation: {
      is_valid: structuralValid,
      latex_preserved: latexPreserved,
      formatting_preserved: Boolean(translatedText),
      notes: latexPreserved ? [] : ["LaTeX delimiter count differs."],
    },
    validation_flags: Array.from(new Set(flags)),
  };
}

export function parseNcertTranslationV2Response(
  rawText: string,
  input: TranslationV2Input
): TranslationV2Output {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = parseAiJson<Record<string, unknown>>(cleaned);
  return validateAndNormalizeTranslationV2(parsed, input);
}

export async function translateWithNcertEngineV2(
  input: TranslationV2Input
): Promise<TranslationV2Output & { costEstimate?: CostEstimateResult }> {
  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = buildNcertTranslationV2Prompt(input);
    const response = await model.generateContent(prompt);
    const rawText = response.response.text();
    const translated = parseNcertTranslationV2Response(rawText, input);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(rawText.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      ...translated,
      costEstimate,
    };
  });
}
