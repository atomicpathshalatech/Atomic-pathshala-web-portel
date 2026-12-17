import { parseAiJson } from "@/lib/ai/latex-json";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { balanceLatexDelimiters } from "@/lib/questions/academic-solution-validator";
import { executeGeminiInteractive } from "@/lib/questions/gemini-engine";
import { geminiKeyManager, type CostEstimateResult } from "@/lib/ai/gemini-key-manager";

export type DifficultyLevelV2 =
  | "LEVEL_1"
  | "LEVEL_2"
  | "LEVEL_3"
  | "LEVEL_4"
  | "LEVEL_5";

export type ExamTargetV2 =
  | "NEET_UG"
  | "JEE_MAIN"
  | "JEE_ADVANCED"
  | "AIIMS_CONCEPTUAL";

export type IntelligenceValidationStatus = "VALIDATED" | "NEEDS_REVIEW" | "REJECTED";

export interface ComplexityBreakdown {
  conceptual_depth: number;
  number_of_concepts: number;
  reasoning_complexity: number;
  application_complexity: number;
  calculation_complexity: number;
  distractor_quality: number;
  information_interpretation: number;
  logical_dependencies: number;
}

export interface QuestionIntelligenceV2Output {
  question_id: string | null;
  original_difficulty: DifficultyLevelV2 | string | null;
  evaluated_difficulty: DifficultyLevelV2;
  difficulty_score: number;
  complexity_breakdown: ComplexityBreakdown;
  subject: "Physics" | "Chemistry" | "Biology" | string;
  examination_target: ExamTargetV2 | string;
  concept_count: number;
  reasoning_type: string;
  refinement_required: boolean;
  refined_question: string | null;
  options: Record<string, string> | null;
  correct_option: string | null;
  validation_status: IntelligenceValidationStatus;
  validation_flags: string[];
  difficulty_justification: string;
}

export interface QuestionIntelligenceV2Input {
  questionId?: string | null;
  subject: "Physics" | "Chemistry" | "Biology" | string;
  examinationTarget?: ExamTargetV2;
  originalDifficulty?: DifficultyLevelV2 | string | null;
  targetDifficulty?: DifficultyLevelV2;
  questionText: string;
  options?: Record<string, string>;
  correctOption?: string | null;
  sourceMaterial?: string;
  refineIfEasy?: boolean;
}

export const DIFFICULTY_INTELLIGENCE_V2_SYSTEM_PROMPT = `You are the Advanced Question Intelligence and Difficulty Evaluation Engine of Atomic Pathshala.
Your responsibility is to evaluate, classify, improve, and validate the academic difficulty of questions for NEET UG, JEE Main, JEE Advanced, and AIIMS-style conceptual practice.

CORE OBJECTIVE:
Do NOT confuse lengthy questions with difficult questions.
A genuinely difficult question requires meaningful thinking, conceptual understanding, logical reasoning, or application of multiple principles. Evaluate every question on its actual academic complexity rather than its word count.

DIFFICULTY CLASSIFICATION:
- LEVEL_1 (BASIC): Direct NCERT facts, basic formula application, simple conceptual understanding, single-step questions.
- LEVEL_2 (MODERATE): Conceptual application, two-step reasoning, basic numerical interpretation, comparison of related concepts.
- LEVEL_3 (DIFFICULT): Multiple conceptual relationships, non-obvious applications, complex statement evaluation, multi-step numerical reasoning, strong conceptual distractors.
- LEVEL_4 (VERY DIFFICULT): Integration of multiple concepts, complex analytical reasoning, interpretation of unfamiliar representations, multiple interdependent statements, non-trivial problem-solving.
- LEVEL_5 (ADVANCED): Deep conceptual integration, complex multi-stage reasoning, challenging numerical/analytical problems, unfamiliar but syllabus-relevant applications, high-level scientific interpretation.

8-DIMENSION COMPLEXITY EVALUATION (1 to 5 each):
1. conceptual_depth (weight 20%)
2. reasoning_complexity (weight 20%)
3. application_complexity (weight 15%)
4. number_of_concepts (weight 15%)
5. information_interpretation (weight 10%)
6. distractor_quality (weight 10%)
7. calculation_complexity (weight 10%)
8. logical_dependencies (1-5 analytical dependency rating)

ANTI-EASY QUESTION FILTER:
Flag or reject questions that:
- Reveal the answer directly in the question stem.
- Use obviously incorrect or duplicate distractors.
- Test only superficial memorization when advanced difficulty (LEVEL_3+) is requested.
- Have predictable matching pairs or trivial statement combinations.
- Can be solved through grammatical clues.
- Claim advanced difficulty without genuine conceptual complexity.
Note: Do NOT reject legitimate direct NCERT questions when requested difficulty is LEVEL_1 (BASIC).

QUESTION REFINEMENT (when refinement is requested or easy question needs upgrade):
1. Identify original learning objective and preserve the underlying concept.
2. Deepen reasoning (multi-concept integration, conceptual traps, statement analysis, multi-step reasoning, data interpretation, or NCERT exceptions) without inflating word count unnecessarily.
3. Ensure plausible distractors and independently verify the correct answer.

ACADEMIC VALIDATION:
Solve independently, verify every statement, check for multiple correct answers, verify calculations, source grounding, exam suitability, and syllabus compliance. If validation fails, set validation_status to "NEEDS_REVIEW".

FINAL OUTPUT CONTRACT:
Return valid machine-readable JSON ONLY (no Markdown fences, no extra prose):
{
  "question_id": "<string or null>",
  "original_difficulty": "LEVEL_1" | "LEVEL_2" | "LEVEL_3" | "LEVEL_4" | "LEVEL_5" | null,
  "evaluated_difficulty": "LEVEL_1" | "LEVEL_2" | "LEVEL_3" | "LEVEL_4" | "LEVEL_5",
  "difficulty_score": 3.45,
  "complexity_breakdown": {
    "conceptual_depth": 4,
    "number_of_concepts": 3,
    "reasoning_complexity": 4,
    "application_complexity": 3,
    "calculation_complexity": 2,
    "distractor_quality": 4,
    "information_interpretation": 3,
    "logical_dependencies": 4
  },
  "subject": "Physics" | "Chemistry" | "Biology",
  "examination_target": "NEET_UG" | "JEE_MAIN" | "JEE_ADVANCED" | "AIIMS_CONCEPTUAL",
  "concept_count": 2,
  "reasoning_type": "Multi-Concept Integration | Statement Analysis | Multi-Step Numerical | Data Interpretation | Conceptual Trap | Direct Recall | ...",
  "refinement_required": false,
  "refined_question": null,
  "options": null,
  "correct_option": "A" | "B" | "C" | "D" | null,
  "validation_status": "VALIDATED" | "NEEDS_REVIEW" | "REJECTED",
  "validation_flags": [],
  "difficulty_justification": "Concise justification of the evaluated difficulty based on conceptual complexity."
}`;

export function buildDifficultyIntelligenceV2Prompt(input: QuestionIntelligenceV2Input): string {
  const lines: string[] = [
    DIFFICULTY_INTELLIGENCE_V2_SYSTEM_PROMPT,
    "",
    "QUESTION TO EVALUATE:",
    `Question ID: ${input.questionId ?? "null"}`,
    `Subject: ${input.subject}`,
    `Examination Target: ${input.examinationTarget || "NEET_UG"}`,
    `Original Difficulty: ${input.originalDifficulty ?? "null"}`,
  ];

  if (input.targetDifficulty) {
    lines.push(`Target Difficulty: ${input.targetDifficulty}`);
  }
  lines.push(`Refine If Easy/Insufficient: ${input.refineIfEasy ? "YES" : "NO"}`);
  lines.push(`Question: ${input.questionText}`);

  if (input.options && Object.values(input.options).some((v) => v?.trim())) {
    lines.push(`Options: ${JSON.stringify(input.options)}`);
  }
  if (input.correctOption) {
    lines.push(`Supplied Correct Option (verify independently): ${input.correctOption}`);
  }
  if (input.sourceMaterial?.trim()) {
    lines.push(`Source Material Context:\n${input.sourceMaterial.trim()}`);
  }

  lines.push("", "Return ONLY the JSON object matching the Final Output Contract.");
  return lines.join("\n");
}

function clampScore(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 2;
  return Math.min(5, Math.max(1, Math.round(n)));
}

export function computeWeightedDifficultyScore(b: ComplexityBreakdown): number {
  const weighted =
    b.conceptual_depth * 0.2 +
    b.reasoning_complexity * 0.2 +
    b.application_complexity * 0.15 +
    b.number_of_concepts * 0.15 +
    b.information_interpretation * 0.1 +
    b.distractor_quality * 0.1 +
    b.calculation_complexity * 0.1;
  return Number(weighted.toFixed(2));
}

export function scoreToDifficultyLevel(score: number): DifficultyLevelV2 {
  if (score < 1.8) return "LEVEL_1";
  if (score < 2.6) return "LEVEL_2";
  if (score < 3.4) return "LEVEL_3";
  if (score < 4.2) return "LEVEL_4";
  return "LEVEL_5";
}

function normalizeDifficultyLevel(raw: unknown, fallback: DifficultyLevelV2): DifficultyLevelV2 {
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
  if (upper === "EASY" || upper === "BASIC") return "LEVEL_1";
  if (upper === "MEDIUM" || upper === "MODERATE") return "LEVEL_2";
  if (upper === "HARD" || upper === "DIFFICULT") return "LEVEL_3";
  if (upper === "VERY_HARD" || upper === "VERY_DIFFICULT") return "LEVEL_4";
  if (upper === "ADVANCED") return "LEVEL_5";
  return fallback;
}

/**
 * Deterministic validation + Anti-Easy Filter for Difficulty & Question Intelligence V2.
 */
export function validateDifficultyIntelligenceV2Output(
  raw: unknown,
  input: QuestionIntelligenceV2Input
): QuestionIntelligenceV2Output {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawBreakdown = (data.complexity_breakdown && typeof data.complexity_breakdown === "object"
    ? data.complexity_breakdown
    : {}) as Record<string, unknown>;

  const breakdown: ComplexityBreakdown = {
    conceptual_depth: clampScore(rawBreakdown.conceptual_depth),
    number_of_concepts: clampScore(rawBreakdown.number_of_concepts),
    reasoning_complexity: clampScore(rawBreakdown.reasoning_complexity),
    application_complexity: clampScore(rawBreakdown.application_complexity),
    calculation_complexity: clampScore(rawBreakdown.calculation_complexity),
    distractor_quality: clampScore(rawBreakdown.distractor_quality),
    information_interpretation: clampScore(rawBreakdown.information_interpretation),
    logical_dependencies: clampScore(rawBreakdown.logical_dependencies),
  };

  const difficultyScore = computeWeightedDifficultyScore(breakdown);
  const baselineDifficulty = scoreToDifficultyLevel(difficultyScore);
  const evaluatedDifficulty = normalizeDifficultyLevel(
    data.evaluated_difficulty,
    baselineDifficulty
  );

  const flags: string[] = Array.isArray(data.validation_flags)
    ? data.validation_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];

  const conceptCount = Math.max(
    1,
    Math.round(Number(data.concept_count) || breakdown.number_of_concepts)
  );

  // Anti-Easy Filter checks
  const targetDiff = input.targetDifficulty || normalizeDifficultyLevel(input.originalDifficulty, evaluatedDifficulty);
  const isAdvancedRequested =
    targetDiff === "LEVEL_3" || targetDiff === "LEVEL_4" || targetDiff === "LEVEL_5";

  if (isAdvancedRequested && difficultyScore < 2.2) {
    flags.push(
      `ANTI_EASY_FILTER: Weighted difficulty score (${difficultyScore}) is too low for requested ${targetDiff}.`
    );
  }

  if (input.options) {
    const optVals = Object.values(input.options).map((v) => v.trim().toLowerCase()).filter(Boolean);
    if (optVals.length >= 2 && new Set(optVals).size < optVals.length) {
      flags.push("ANTI_EASY_FILTER: Duplicate distractors detected in options.");
    }
  }

  let refinementRequired = Boolean(data.refinement_required);
  if (input.targetDifficulty) {
    const levelOrder: Record<DifficultyLevelV2, number> = {
      LEVEL_1: 1,
      LEVEL_2: 2,
      LEVEL_3: 3,
      LEVEL_4: 4,
      LEVEL_5: 5,
    };
    if (levelOrder[evaluatedDifficulty] < levelOrder[input.targetDifficulty]) {
      refinementRequired = true;
    }
  }

  const refinedQuestion = data.refined_question
    ? balanceLatexDelimiters(normalizeCleanSolution(String(data.refined_question)).trim())
    : null;

  let refinedOptions: Record<string, string> | null = null;
  if (data.options && typeof data.options === "object") {
    refinedOptions = {};
    for (const [k, v] of Object.entries(data.options as Record<string, unknown>)) {
      refinedOptions[k.toUpperCase()] = balanceLatexDelimiters(
        normalizeCleanSolution(String(v ?? "")).trim()
      );
    }
  }

  const rawCorrect = data.correct_option ?? input.correctOption ?? null;
  const correctOption =
    rawCorrect === null || rawCorrect === undefined || String(rawCorrect).trim() === ""
      ? null
      : String(rawCorrect).trim().replace(/^\(([A-Da-d])\)$/, "$1").toUpperCase();

  let validationStatus: IntelligenceValidationStatus = "VALIDATED";
  const rawStatus = String(data.validation_status || "").trim().toUpperCase();
  if (rawStatus === "REJECTED" || rawStatus === "NEEDS_REVIEW" || rawStatus === "VALIDATED") {
    validationStatus = rawStatus as IntelligenceValidationStatus;
  }
  if (flags.length > 0 && validationStatus === "VALIDATED") {
    validationStatus = "NEEDS_REVIEW";
  }

  return {
    question_id: input.questionId ?? (data.question_id ? String(data.question_id) : null),
    original_difficulty: input.originalDifficulty ?? (data.original_difficulty ? String(data.original_difficulty) : null),
    evaluated_difficulty: evaluatedDifficulty,
    difficulty_score: difficultyScore,
    complexity_breakdown: breakdown,
    subject: String(data.subject || input.subject || "Biology").trim(),
    examination_target: String(data.examination_target || input.examinationTarget || "NEET_UG").trim(),
    concept_count: conceptCount,
    reasoning_type: String(data.reasoning_type || "Conceptual Reasoning").trim(),
    refinement_required: refinementRequired,
    refined_question: refinedQuestion,
    options: refinedOptions,
    correct_option: correctOption,
    validation_status: validationStatus,
    validation_flags: Array.from(new Set(flags)),
    difficulty_justification:
      String(data.difficulty_justification || "").trim() ||
      `Evaluated as ${evaluatedDifficulty} (weighted score ${difficultyScore}/5.00 across ${conceptCount} concept(s)).`,
  };
}

export function parseDifficultyIntelligenceV2Response(
  rawText: string,
  input: QuestionIntelligenceV2Input
): QuestionIntelligenceV2Output {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = parseAiJson<Record<string, unknown>>(cleaned);
  return validateDifficultyIntelligenceV2Output(parsed, input);
}

export async function evaluateAndRefineQuestionV2(
  input: QuestionIntelligenceV2Input
): Promise<QuestionIntelligenceV2Output & { costEstimate?: CostEstimateResult }> {
  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = buildDifficultyIntelligenceV2Prompt(input);
    const response = await model.generateContent(prompt);
    const rawText = response.response.text();
    const evaluated = parseDifficultyIntelligenceV2Response(rawText, input);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(rawText.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      ...evaluated,
      costEstimate,
    };
  });
}
