import { parseAiJson } from "@/lib/ai/latex-json";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { balanceLatexDelimiters } from "@/lib/questions/academic-solution-validator";
import {
  validateAndNormalizeV2Output,
  type UnifiedSolutionOutput,
} from "@/lib/solutions/unified-solution-engine";
import {
  executeGeminiInteractive,
  generateUnifiedSolutionV2,
} from "@/lib/questions/gemini-engine";
import { geminiKeyManager, type CostEstimateResult } from "@/lib/ai/gemini-key-manager";

export type QuestionSourceType =
  | "NCERT_TEXTBOOK"
  | "NCERT_EXEMPLAR"
  | "PYQ"
  | "PDF_GROUNDING";

export type QuestionDifficultyV2 =
  | "LEVEL_1"
  | "LEVEL_2"
  | "LEVEL_3"
  | "LEVEL_4"
  | "LEVEL_5";

export type ExaminationTarget =
  | "NEET_UG"
  | "JEE_MAIN"
  | "JEE_ADVANCED"
  | "AIIMS_CONCEPTUAL";

export type QuestionStatusV2 = "APPROVED" | "NEEDS_REVIEW" | "REJECTED";
export type ValidationStatusV2 = "PASSED" | "NEEDS_REVIEW" | "FAILED";

export interface GeneratedQuestionV2 {
  question_status: QuestionStatusV2;
  subject: "Physics" | "Chemistry" | "Biology" | string;
  class: string | null;
  chapter: string;
  topic: string;
  source_type: QuestionSourceType;
  source_reference: string | null;
  examination_target: ExaminationTarget | string;
  difficulty_level: QuestionDifficultyV2;
  question_type: string;
  question_en: string;
  question_hi: string;
  options_en: Record<string, string>;
  options_hi: Record<string, string>;
  correct_option: string | null;
  solution_en: string;
  solution_hi: string;
  concept_tested: string;
  validation_status: ValidationStatusV2;
  validation_flags: string[];
}

export interface QuestionGenerationV2Input {
  subject: "Physics" | "Chemistry" | "Biology" | string;
  classLevel?: string;
  chapter?: string;
  topic?: string;
  sourceType: QuestionSourceType;
  sourceMaterial?: string;
  sourceReference?: string | null;
  examinationTarget?: ExaminationTarget;
  difficultyLevel?: QuestionDifficultyV2;
  questionType?: string;
  count?: number;
  exactSourceReproduction?: boolean;
  avoidConcepts?: string[];
  /** When true, runs a second pass through Unified Solution Engine V2 to independently verify answer & solution. */
  verifyWithSolutionEngine?: boolean;
}

const SOURCE_MODE_GUIDANCE: Record<QuestionSourceType, string> = {
  NCERT_TEXTBOOK: `NCERT MODE:
- Generate questions using important NCERT statements, hidden conceptual details, definitions, scientific terminology, examples, observations, tables, diagrams, graphs, exceptions, and relationships between concepts.
- Every question must be traceable to its supporting NCERT source.`,
  NCERT_EXEMPLAR: `NCERT EXEMPLAR MODE:
- Use Exemplar concepts, reasoning patterns, and application-based structures.
- Generate original questions unless Exact Source Reproduction is explicitly requested.`,
  PYQ: `PYQ MODE:
- Use verified PYQs to understand examination patterns, conceptual depth, and question structures.
- Do NOT falsely label newly generated questions as original PYQs.`,
  PDF_GROUNDING: `PDF GROUNDING MODE:
- Use the uploaded PDF content as the primary source.
- Do NOT introduce unsupported facts or unrelated concepts.`,
};

export const QUESTION_GENERATION_ENGINE_V2_SYSTEM_PROMPT = `You are the Advanced Academic Question Generation Engine of Atomic Pathshala.
You are an expert question setter for NEET UG, JEE Main, JEE Advanced, and AIIMS-style conceptual practice in Physics, Chemistry, and Biology.

CORE PRINCIPLE:
MINIMUM REPETITION + MAXIMUM CONCEPTUAL DEPTH.
Questions must test conceptual understanding, analytical reasoning, application of principles, multi-concept integration, scientific interpretation, logical elimination, and numerical problem-solving.
Avoid questions that can be answered simply by recognizing a familiar sentence.

DIFFICULTY LEVELS:
- LEVEL_1 (Easy): Direct NCERT knowledge and basic conceptual understanding.
- LEVEL_2 (Moderate): Conceptual application and straightforward reasoning.
- LEVEL_3 (Difficult): Multi-step reasoning, conceptual integration, and strong distractors.
- LEVEL_4 (Very Difficult): Complex statements, hidden conceptual relationships, analytical reasoning, and non-obvious applications.
- LEVEL_5 (Advanced): Challenging multi-concept problems requiring deeper reasoning and independent analysis.
Difficulty must come from actual conceptual complexity, not unnecessarily complicated language.

QUESTION TYPE RULES:
- Multiple Statement: Statements must be scientifically precise, independently verifiable, free of ambiguity, and avoid obvious combinations.
- Match the Column: Use meaningful conceptual relationships, avoid predictable matching, validate all pairs and final matching sequence, prevent duplicate/ambiguous combinations.
- Assertion-Reason: Assertion and Reason must be independently evaluated; verify whether Reason correctly explains Assertion; follow the selected exam's convention.
- Numerical: Ensure sufficient data and an independently verified answer with SI units.

SUBJECT-SPECIFIC RULES:
- Physics: Prioritize multi-concept numericals, physical laws, graph interpretation, experimental reasoning, dimensional analysis, conceptual traps, and multi-step calculations.
- Chemistry: Physical (multi-step numericals, equilibrium/thermodynamics); Organic (electronic effects, mechanisms, stability, acidity/basicity, selectivity); Inorganic (NCERT factual accuracy, exceptions, trends, coordination chemistry).
- Biology: Prioritize hidden NCERT statements, conceptual relationships, multiple statement questions, biological mechanisms, experimental interpretation, diagram-based reasoning, and exceptions. Never invent facts outside the prescribed source.

DISTRACTOR ENGINE:
Every question must have 4 scientifically plausible distractors representing common conceptual misunderstandings, incorrect principle application, confusion between related concepts, incorrect logical conclusions, or common calculation errors.
Avoid obviously incorrect options, repeated options, grammatically mismatched options, or wording that reveals the answer.

ORIGINALITY & SOURCE INTEGRITY:
- Never simply change numbers or names in an existing question and call it original.
- Never silently substitute one source for another.
- Never claim a question is NCERT-derived without a supporting source; set source_reference to null if unavailable.

FINAL OUTPUT CONTRACT:
Return valid machine-readable JSON ONLY (no Markdown fences, no extra prose) with schema:
{
  "questions": [
    {
      "question_status": "APPROVED" | "NEEDS_REVIEW",
      "subject": "Physics" | "Chemistry" | "Biology",
      "class": "11" | "12" | null,
      "chapter": "Chapter Name",
      "topic": "Topic Name",
      "source_type": "NCERT_TEXTBOOK" | "NCERT_EXEMPLAR" | "PYQ" | "PDF_GROUNDING",
      "source_reference": "Exact verified reference or null",
      "examination_target": "NEET_UG" | "JEE_MAIN" | "JEE_ADVANCED" | "AIIMS_CONCEPTUAL",
      "difficulty_level": "LEVEL_1" | "LEVEL_2" | "LEVEL_3" | "LEVEL_4" | "LEVEL_5",
      "question_type": "Single Correct MCQ" | "Multiple Statement" | "Assertion-Reason" | "Match the Column" | "Numerical" | "Diagram-Based" | "Graph-Based" | "Experimental" | "Application-Based" | "Multiple Concept Integration",
      "question_en": "Complete question in English with balanced LaTeX ($...$)",
      "question_hi": "Scientifically faithful Hindi translation in Devanagari preserving formulas/symbols",
      "options_en": { "A": "...", "B": "...", "C": "...", "D": "..." },
      "options_hi": { "A": "...", "B": "...", "C": "...", "D": "..." },
      "correct_option": "A" | "B" | "C" | "D",
      "solution_en": "Concise, print-ready English solution (Unified Solution Engine standard)",
      "solution_hi": "Scientifically faithful Hindi solution in Devanagari",
      "concept_tested": "Core concept tested",
      "validation_status": "PASSED" | "NEEDS_REVIEW",
      "validation_flags": []
    }
  ]
}`;

export function buildQuestionGenerationV2Prompt(input: QuestionGenerationV2Input): string {
  const count = Math.min(Math.max(input.count ?? 1, 1), 10);
  const exam = input.examinationTarget || "NEET_UG";
  const diff = input.difficultyLevel || "LEVEL_3";

  const lines: string[] = [
    QUESTION_GENERATION_ENGINE_V2_SYSTEM_PROMPT,
    "",
    SOURCE_MODE_GUIDANCE[input.sourceType],
    "",
    "GENERATION PARAMETERS:",
    `- Count: ${count}`,
    `- Subject: ${input.subject}`,
    `- Class: ${input.classLevel || "11 or 12"}`,
    `- Chapter: ${input.chapter || "Appropriate to subject/source"}`,
    `- Topic: ${input.topic || "Core conceptual area"}`,
    `- Source Type: ${input.sourceType}`,
    `- Source Reference: ${input.sourceReference ?? "null (do not fabricate if not verified)"}`,
    `- Examination Target: ${exam}`,
    `- Difficulty Level: ${diff}`,
    `- Question Type: ${input.questionType || "Varied conceptual formats suited to the topic"}`,
  ];

  if (input.exactSourceReproduction && input.sourceType === "NCERT_EXEMPLAR") {
    lines.push("- Exact Source Reproduction: ENABLED");
  }
  if (input.avoidConcepts?.length) {
    lines.push(`- Avoid Repeating Concepts: ${input.avoidConcepts.join(", ")}`);
  }
  if (input.sourceMaterial?.trim()) {
    lines.push("", "PRIMARY SOURCE MATERIAL (DO NOT SUBSTITUTE):", input.sourceMaterial.trim());
  } else {
    lines.push(
      "",
      "NOTE: No verbatim source excerpt was supplied. Stay strictly within verified syllabus concepts and set source_reference to null unless explicitly provided above."
    );
  }

  lines.push("", "Return ONLY the JSON object matching the Final Output Contract.");
  return lines.join("\n");
}

function normalizeOptionsMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return { A: "", B: "", C: "", D: "" };
  const obj = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of ["A", "B", "C", "D"]) {
    const val = obj[key] ?? obj[key.toLowerCase()] ?? "";
    out[key] = balanceLatexDelimiters(normalizeCleanSolution(String(val)).trim());
  }
  return out;
}

function normalizeDifficultyV2(raw: unknown, fallback: QuestionDifficultyV2): QuestionDifficultyV2 {
  const upper = String(raw || "").trim().toUpperCase();
  if (
    upper === "LEVEL_1" ||
    upper === "LEVEL_2" ||
    upper === "LEVEL_3" ||
    upper === "LEVEL_4" ||
    upper === "LEVEL_5"
  ) {
    return upper;
  }
  return fallback;
}

/**
 * Applies the Section 11 Final Quality Gate to a generated question.
 * Ensures bilingual completeness, 4 distinct non-empty options, valid correct_option,
 * source integrity, and clean LaTeX delimiters.
 */
export function validateGeneratedQuestionV2(
  raw: unknown,
  input: QuestionGenerationV2Input
): GeneratedQuestionV2 {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flags: string[] = Array.isArray(data.validation_flags)
    ? data.validation_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];

  const questionEn = balanceLatexDelimiters(
    normalizeCleanSolution(String(data.question_en ?? "")).trim()
  );
  const questionHi = balanceLatexDelimiters(
    normalizeCleanSolution(String(data.question_hi ?? "")).trim()
  );
  const optionsEn = normalizeOptionsMap(data.options_en);
  const optionsHi = normalizeOptionsMap(data.options_hi);

  const solCheck: UnifiedSolutionOutput = validateAndNormalizeV2Output(
    {
      status: "VERIFIED",
      difficulty: data.difficulty_level || input.difficultyLevel || "LEVEL_2",
      correct_option: data.correct_option ?? null,
      solution_en: data.solution_en ?? "",
      solution_hi: data.solution_hi ?? "",
      subject: data.subject ?? input.subject,
      concept: data.concept_tested ?? "Core Concept",
      ncert_reference: null,
      validation_flags: [],
    },
    {
      subject: input.subject,
      statementEn: questionEn,
      statementHi: questionHi,
      optionsEn,
      optionsHi,
    }
  );

  flags.push(...solCheck.validation_flags);

  if (!questionEn) flags.push("MISSING_QUESTION_EN: English question text is empty.");
  if (!questionHi) flags.push("MISSING_QUESTION_HI: Hindi question text is empty.");

  const enVals = Object.values(optionsEn);
  const hiVals = Object.values(optionsHi);
  if (enVals.some((v) => !v)) flags.push("INCOMPLETE_OPTIONS_EN: One or more English options are empty.");
  if (hiVals.some((v) => !v)) flags.push("INCOMPLETE_OPTIONS_HI: One or more Hindi options are empty.");

  const distinctEn = new Set(enVals.map((v) => v.toLowerCase()).filter(Boolean));
  if (distinctEn.size < 4 && enVals.every(Boolean)) {
    flags.push("DUPLICATE_OPTIONS_EN: English options are not all distinct.");
  }

  if (solCheck.correct_option && !["A", "B", "C", "D"].includes(solCheck.correct_option)) {
    if (!/^-?\d+(\.\d+)?$/.test(solCheck.correct_option)) {
      flags.push(`INVALID_CORRECT_OPTION: Unexpected option "${solCheck.correct_option}".`);
    }
  }

  const rawRef = data.source_reference;
  const sourceReference =
    rawRef === null || rawRef === undefined || String(rawRef).trim() === "" || String(rawRef).trim().toLowerCase() === "null"
      ? input.sourceReference ?? null
      : String(rawRef).trim();

  if (input.sourceType === "NCERT_TEXTBOOK" && !input.sourceMaterial && !sourceReference) {
    flags.push("UNVERIFIED_NCERT_SOURCE: No NCERT excerpt or verified source_reference provided.");
  }

  const hasCriticalFailure = flags.length > 0;
  const validationStatus: ValidationStatusV2 = hasCriticalFailure ? "NEEDS_REVIEW" : "PASSED";
  const questionStatus: QuestionStatusV2 = hasCriticalFailure ? "NEEDS_REVIEW" : "APPROVED";

  return {
    question_status: questionStatus,
    subject: solCheck.subject,
    class: data.class ? String(data.class).trim() : input.classLevel ?? null,
    chapter: String(data.chapter || input.chapter || "").trim() || "General",
    topic: String(data.topic || input.topic || "").trim() || "Core Concept",
    source_type: input.sourceType,
    source_reference: sourceReference,
    examination_target: String(data.examination_target || input.examinationTarget || "NEET_UG").trim(),
    difficulty_level: normalizeDifficultyV2(
      data.difficulty_level,
      input.difficultyLevel || "LEVEL_2"
    ),
    question_type: String(data.question_type || input.questionType || "Single Correct MCQ").trim(),
    question_en: questionEn,
    question_hi: questionHi,
    options_en: optionsEn,
    options_hi: optionsHi,
    correct_option: solCheck.correct_option,
    solution_en: solCheck.solution_en,
    solution_hi: solCheck.solution_hi,
    concept_tested: String(data.concept_tested || solCheck.concept || "Core Concept").trim(),
    validation_status: validationStatus,
    validation_flags: Array.from(new Set(flags)),
  };
}

export function parseQuestionGenerationV2Response(
  rawText: string,
  input: QuestionGenerationV2Input
): GeneratedQuestionV2[] {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = parseAiJson<{ questions?: unknown[] } | unknown[]>(cleaned);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.questions)
    ? parsed.questions
    : [parsed];

  return list.map((item) => validateGeneratedQuestionV2(item, input));
}

/**
 * Generates questions using AI Question Generation Engine V2 and optionally runs
 * Section 9 Step 9 independent verification via Unified Solution Engine V2.
 */
export async function generateQuestionsV2(
  input: QuestionGenerationV2Input
): Promise<{
  questions: GeneratedQuestionV2[];
  costEstimate?: CostEstimateResult;
}> {
  const result = await executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = buildQuestionGenerationV2Prompt(input);
    const response = await model.generateContent(prompt);
    const rawText = response.response.text();
    const questions = parseQuestionGenerationV2Response(rawText, input);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(rawText.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return { questions, costEstimate };
  });

  if (input.verifyWithSolutionEngine) {
    const verifiedQuestions: GeneratedQuestionV2[] = [];
    for (const q of result.questions) {
      const sol = await generateUnifiedSolutionV2({
        subject: q.subject,
        statementEn: q.question_en,
        statementHi: q.question_hi,
        optionsEn: q.options_en,
        optionsHi: q.options_hi,
        questionType: q.question_type,
        suppliedAnswerKey: q.correct_option ?? undefined,
        verifiedNcertContext: input.sourceMaterial,
        sourceModule: "AI Generated Questions",
      });

      const mergedFlags = Array.from(new Set([...q.validation_flags, ...sol.validation_flags]));
      const needsReview =
        mergedFlags.length > 0 || sol.status !== "VERIFIED" || q.validation_status !== "PASSED";

      verifiedQuestions.push({
        ...q,
        correct_option: sol.correct_option ?? q.correct_option,
        solution_en: sol.solution_en || q.solution_en,
        solution_hi: sol.solution_hi || q.solution_hi,
        validation_flags: mergedFlags,
        validation_status: needsReview ? "NEEDS_REVIEW" : "PASSED",
        question_status: needsReview ? "NEEDS_REVIEW" : "APPROVED",
      });
    }
    return { questions: verifiedQuestions, costEstimate: result.costEstimate };
  }

  return result;
}
