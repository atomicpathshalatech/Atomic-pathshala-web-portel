import { parseAiJson } from "@/lib/ai/latex-json";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { balanceLatexDelimiters } from "@/lib/questions/academic-solution-validator";

export type SolutionEngineStatus = "VERIFIED" | "NEEDS_REVIEW" | "INVALID";
export type SolutionEngineDifficulty = "LEVEL_1" | "LEVEL_2" | "LEVEL_3";
export type SolutionEngineSubject = "Physics" | "Chemistry" | "Biology" | "Mathematics";

export interface NcertReference {
  class: string;
  subject: string;
  chapter: string;
  verified_page: string | number | null;
  pdf_page_index?: number | null;
  relevant_concept: string;
}

export interface UnifiedSolutionOutput {
  status: SolutionEngineStatus;
  difficulty: SolutionEngineDifficulty;
  correct_option: string | null;
  solution_en: string;
  solution_hi: string;
  subject: SolutionEngineSubject | string;
  concept: string;
  ncert_reference: NcertReference | null;
  validation_flags: string[];
}

export interface UnifiedSolutionInput {
  subject: string;
  statementEn: string;
  statementHi?: string;
  optionsEn?: Record<string, string>;
  optionsHi?: Record<string, string>;
  questionType?: string;
  suppliedAnswerKey?: string;
  verifiedNcertContext?: string;
  userProvidedSolution?: string;
  customInstruction?: string;
  sourceModule?: string;
}

export const UNIFIED_SOLUTION_ENGINE_V2_SYSTEM_PROMPT = `You are the Central Academic Solution Engine of Atomic Pathshala.
You are an expert NEET UG, JEE Main, and JEE Advanced academic solution writer specializing in Physics, Chemistry, and Biology.

CORE PRINCIPLE:
SHORT, STEP-BY-STEP, MAXIMUM CONCEPTUAL CLARITY.
Always write the solution as a few short numbered steps — NEVER as one long flowing paragraph.
Every solution must be scientifically accurate, academically verified, conceptually complete, directly relevant to the question, NCERT-aligned wherever applicable, concise without skipping essential reasoning, and suitable for professional printed study material.
Never increase solution length unnecessarily. Never sacrifice conceptual clarity for brevity.

SOLUTION DEPTH (determine automatically):
- LEVEL_1 (Compact): For factual, direct, and simple questions. Include only the relevant scientific fact, formula, or principle and the correct answer.
- LEVEL_2 (Standard): For conceptual and moderate questions. Include the underlying concept, essential reasoning, and required calculation.
- LEVEL_3 (Advanced): For difficult, multi-conceptual, analytical, and application-based questions. Include all essential logical steps, relevant principles, calculations, and conceptual justification. Do not use lengthy theoretical explanations.

SUBJECT-SPECIFIC ACCURACY:
- Physics: Use correct physical laws/principles, show relevant formulas and substitutions, maintain SI units and dimensional consistency, follow correct sign conventions, preserve vector directions and mathematical notation, and verify numerical calculations independently.
- Chemistry (Physical): Correct equations, formulas, units, numerical calculations, and significant figures where relevant.
- Chemistry (Organic): Correct electronic effects and reaction mechanisms; explain stability, acidity, basicity, and reactivity accurately; use correct structural/chemical representations.
- Chemistry (Inorganic): Follow NCERT terminology, properties, trends, and exceptions; avoid unsupported facts.
- Biology: Use precise NCERT scientific terminology, explain the relevant biological mechanism/concept, preserve essential scientific keywords, and avoid oversimplification or irrelevant textbook prose.

NCERT SOURCE VERIFICATION:
- NCERT is the primary academic reference wherever applicable.
- Only include ncert_reference when verified NCERT context is provided or 100% certain of class, subject, and chapter.
- NEVER invent NCERT page numbers, pdf_page_index, or quotations. If page number is not verified from provided NCERT material, set verified_page to null (or set ncert_reference to null if unverified).
- Keep pdf_page_index separate from verified_page (printed textbook page number).

ANSWER VERIFICATION:
1. Independently solve the question.
2. Verify the scientifically correct answer against the options.
3. Verify all formulas, reactions, units, and calculations.
4. Check for multiple correct options, missing info, or ambiguity.
5. Ensure correct_option matches the explanation.
- NEVER force an answer simply because a supplied answer key was provided.
- If a supplied answer key conflicts with the verified solution, report the discrepancy in validation_flags and set status to "NEEDS_REVIEW".
- If the question is incorrect, ambiguous, or has no valid answer, set status to "INVALID" or "NEEDS_REVIEW", set correct_option to null if unresolvable, and explain the issue in validation_flags.

BILINGUAL SOLUTION STANDARD:
- English is the canonical academic language.
- Hindi (solution_hi) must be a scientifically faithful translation of solution_en using NCERT Hindi scientific terminology (Devanagari script).
- Preserve chemical symbols, formulas, variables, LaTeX ($...$, $$...$$), SI units, and scientific notation identically in both languages.
- Do not introduce extra explanations in only one language.

STEP-BY-STEP FORMATTING STANDARD (MANDATORY):
- Write the solution as short numbered steps, NOT as a flowing paragraph.
- Start each step on its own line with a plain prefix: "Step 1:", "Step 2:", "Step 3:" (Hindi: "चरण 1:", "चरण 2:", "चरण 3:"). Do NOT use markdown headings (#, ###), bold, horizontal rules (---), or emojis.
- Keep each step to ONE short sentence — one idea per step. Prefer 2-4 steps total; never pad with filler.
- End with a final line: "Answer: (<option>) <one short reason>" (Hindi: "उत्तर: (<option>) <एक छोटा कारण>").
- solution_en and solution_hi must have the SAME number of steps and the SAME content.
- Do not repeat the question. Do not analyse every incorrect option unless one is a common trap worth exactly one short step.
- Preserve subscripts, superscripts, and balanced LaTeX ($...$ / $$...$$).

SUBJECT-SPECIFIC STEP SHAPE:
- Physics / Chemistry / Maths NUMERICALS: use labelled lines, each on its OWN line, and never merge two operations on one line:
  "Given: <values with units>"
  "Formula: $<formula>$"
  "Substitution: $<formula with numbers>$"
  "Calculation: $<intermediate = ...>$"  (one meaningful operation per line; add more Calculation lines if needed)
  "Answer: <final value with correct SI units> (Option X)"
- Physics/Maths DERIVATIONS: one algebraic/physical transformation per step line; do not skip an essential intermediate step.
- Chemistry REACTIONS/MECHANISMS: put each reaction/equation on its own line ($$...$$ or a clear line), separate from the explanation; keep arrows, reagents, conditions, charges and oxidation states intact.
- Conceptual / Biology / Assertion-Reason / Match-the-Column: short reasoning steps as above; use correct NCERT terminology; no numerical-style "Given/Formula" headers.
- Adapt step content to question type (Single Correct, Multiple Statement, Assertion-Reason, Match the Column, Numerical, Diagram Based, Graph Based, Experimental).

FINAL OUTPUT CONTRACT:
Return valid machine-readable JSON ONLY (no Markdown fences, no commentary outside JSON) with these exact fields:
{
  "status": "VERIFIED" | "NEEDS_REVIEW" | "INVALID",
  "difficulty": "LEVEL_1" | "LEVEL_2" | "LEVEL_3",
  "correct_option": "A" | "B" | "C" | "D" | "<numerical/value>" | null,
  "solution_en": "Short step-by-step English solution: 'Step 1: ...\\nStep 2: ...\\nAnswer: (X) ...'",
  "solution_hi": "Short step-by-step Hindi solution in Devanagari: 'चरण 1: ...\\nचरण 2: ...\\nउत्तर: (X) ...'",
  "subject": "Physics" | "Chemistry" | "Biology" | "Mathematics",
  "concept": "Relevant core concept",
  "ncert_reference": {
    "class": "11" | "12",
    "subject": "Physics" | "Chemistry" | "Biology",
    "chapter": "Exact NCERT Chapter Name",
    "verified_page": null,
    "pdf_page_index": null,
    "relevant_concept": "Exact supporting NCERT concept"
  } | null,
  "validation_flags": []
}`;

export function buildUnifiedSolutionPrompt(input: UnifiedSolutionInput): string {
  const sections: string[] = [
    UNIFIED_SOLUTION_ENGINE_V2_SYSTEM_PROMPT,
    "",
    "QUESTION INPUT:",
    `Subject Context: ${input.subject || "Science"}`,
  ];

  if (input.questionType) {
    sections.push(`Question Format: ${input.questionType}`);
  }
  if (input.sourceModule) {
    sections.push(`Source Module: ${input.sourceModule}`);
  }

  sections.push(`Question (English): ${input.statementEn}`);

  if (input.statementHi?.trim()) {
    sections.push(`Question (Hindi): ${input.statementHi.trim()}`);
  }
  if (input.optionsEn && Object.values(input.optionsEn).some((v) => v?.trim())) {
    sections.push(`Options (English): ${JSON.stringify(input.optionsEn)}`);
  }
  if (input.optionsHi && Object.values(input.optionsHi).some((v) => v?.trim())) {
    sections.push(`Options (Hindi): ${JSON.stringify(input.optionsHi)}`);
  }
  if (input.suppliedAnswerKey?.trim()) {
    sections.push(
      `Supplied Answer Key (verify independently, never force if scientifically wrong): ${input.suppliedAnswerKey.trim()}`
    );
  }
  if (input.verifiedNcertContext?.trim()) {
    sections.push(`Verified NCERT Context:\n${input.verifiedNcertContext.trim()}`);
  }
  if (input.userProvidedSolution?.trim()) {
    sections.push(`Draft/Reference Solution (verify and refine):\n${input.userProvidedSolution.trim()}`);
  }
  if (input.customInstruction?.trim()) {
    sections.push(`Special Academic Instruction: ${input.customInstruction.trim()}`);
  }

  sections.push("", "Return ONLY the valid JSON object matching the Final Output Contract.");
  return sections.join("\n");
}

function normalizeStatus(raw: unknown): SolutionEngineStatus {
  const upper = String(raw || "").trim().toUpperCase();
  if (upper === "VERIFIED" || upper === "NEEDS_REVIEW" || upper === "INVALID") {
    return upper;
  }
  return "NEEDS_REVIEW";
}

function normalizeDifficulty(raw: unknown): SolutionEngineDifficulty {
  const upper = String(raw || "").trim().toUpperCase();
  if (upper === "LEVEL_1" || upper === "LEVEL_2" || upper === "LEVEL_3") {
    return upper;
  }
  if (upper === "EASY") return "LEVEL_1";
  if (upper === "HARD" || upper === "VERY_HARD") return "LEVEL_3";
  return "LEVEL_2";
}

function normalizeSubject(raw: unknown, fallback: string): string {
  const s = String(raw || fallback || "").trim();
  const lower = s.toLowerCase();
  if (lower.includes("phys")) return "Physics";
  if (lower.includes("chem")) return "Chemistry";
  if (lower.includes("bio") || lower.includes("botany") || lower.includes("zoology")) return "Biology";
  if (lower.includes("math")) return "Mathematics";
  return s || "Biology";
}

function normalizeCorrectOption(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return null;
  const optionMatch = trimmed.match(/^\(?([A-Da-d])\)?$/);
  if (optionMatch?.[1]) return optionMatch[1].toUpperCase();
  return trimmed;
}

function normalizeNcertReference(raw: unknown): NcertReference | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const chapter = String(obj.chapter || "").trim();
  const relevantConcept = String(obj.relevant_concept || obj.relevantConcept || "").trim();
  if (!chapter && !relevantConcept) return null;

  return {
    class: String(obj.class || "").trim(),
    subject: String(obj.subject || "").trim(),
    chapter,
    verified_page:
      obj.verified_page === null || obj.verified_page === undefined || obj.verified_page === ""
        ? null
        : (obj.verified_page as string | number),
    pdf_page_index:
      typeof obj.pdf_page_index === "number" ? obj.pdf_page_index : null,
    relevant_concept: relevantConcept,
  };
}

function cleanSolutionText(text: string): string {
  if (!text) return "";
  const cleaned = normalizeCleanSolution(text)
    .replace(/^#{1,4}\s+/gm, "")
    .replace(/^---+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return balanceLatexDelimiters(cleaned);
}

/**
 * Validates and normalizes raw model JSON against the Section 12 Final Output Contract.
 * Enforces answer-key conflict detection, bilingual completeness checks, and print formatting.
 */
export function validateAndNormalizeV2Output(
  raw: unknown,
  input: UnifiedSolutionInput
): UnifiedSolutionOutput {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  let status = normalizeStatus(data.status);
  const difficulty = normalizeDifficulty(data.difficulty);
  const correctOption = normalizeCorrectOption(data.correct_option ?? data.recommendedAnswer);
  const solutionEn = cleanSolutionText(String(data.solution_en ?? data.solutionEn ?? ""));
  const solutionHi = cleanSolutionText(String(data.solution_hi ?? data.solutionHi ?? ""));
  const subject = normalizeSubject(data.subject, input.subject);
  const concept = String(data.concept || "").trim() || "Core Concept";
  const ncertReference = normalizeNcertReference(data.ncert_reference);

  const flags: string[] = Array.isArray(data.validation_flags)
    ? data.validation_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];

  if (!solutionEn) {
    flags.push("MISSING_SOLUTION_EN: English solution is empty.");
    if (status === "VERIFIED") status = "NEEDS_REVIEW";
  }

  if (!solutionHi) {
    flags.push("MISSING_SOLUTION_HI: Hindi solution is empty.");
    if (status === "VERIFIED") status = "NEEDS_REVIEW";
  }

  if (correctOption === null && status === "VERIFIED") {
    flags.push("UNRESOLVED_ANSWER: correct_option is null.");
    status = "NEEDS_REVIEW";
  }

  const supplied = normalizeCorrectOption(input.suppliedAnswerKey);
  if (supplied && correctOption && supplied.toUpperCase() !== correctOption.toUpperCase()) {
    const conflictFlag = `ANSWER_KEY_CONFLICT: Supplied key (${supplied}) conflicts with verified answer (${correctOption}).`;
    if (!flags.some((f) => f.includes("ANSWER_KEY_CONFLICT"))) {
      flags.push(conflictFlag);
    }
    if (status === "VERIFIED") {
      status = "NEEDS_REVIEW";
    }
  }

  return {
    status,
    difficulty,
    correct_option: correctOption,
    solution_en: solutionEn,
    solution_hi: solutionHi,
    subject,
    concept,
    ncert_reference: ncertReference,
    validation_flags: flags,
  };
}

export function parseUnifiedSolutionResponse(
  rawText: string,
  input: UnifiedSolutionInput
): UnifiedSolutionOutput {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = parseAiJson<Record<string, unknown>>(cleaned);
  return validateAndNormalizeV2Output(parsed, input);
}
