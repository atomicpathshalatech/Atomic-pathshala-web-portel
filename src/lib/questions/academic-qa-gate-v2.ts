import {
  validateQuestionStructureV21,
  type StructuredQuestionV21,
  type ValidateQuestionStructureInput,
} from "@/lib/questions/question-formatting-engine-v2";
import {
  validateAndNormalizeTranslationV2,
  type TranslationV2Output,
} from "@/lib/questions/ncert-hindi-translation-engine-v2";
import {
  validateAndNormalizeV2Output,
  type UnifiedSolutionOutput,
} from "@/lib/solutions/unified-solution-engine";

export type QaLifecycleStatus =
  | "DRAFT"
  | "AI_GENERATED"
  | "PENDING_REVIEW"
  | "VERIFIED"
  | "APPROVED"
  | "REJECTED"
  | "PUBLISHED";

export interface AcademicQaGateInput {
  question_id?: string | null;
  subject: string;
  question_type?: string;
  question_en: string;
  question_hi?: string | null;
  statements?: ValidateQuestionStructureInput["statements"];
  assertion?: string | null;
  reason?: string | null;
  column_i?: ValidateQuestionStructureInput["column_i"];
  column_ii?: ValidateQuestionStructureInput["column_ii"];
  options_en?: Record<string, string>;
  options_hi?: Record<string, string> | null;
  images?: string[];
  diagram_metadata?: ValidateQuestionStructureInput["diagram_metadata"];
  correct_answer?: string | null;
  verified_answer?: string | null;
  solution_en?: string | null;
  solution_hi?: string | null;
  source_reference?: string | null;
  requested_target_status?: QaLifecycleStatus;
}

export interface AcademicQaGateResult {
  qa_status: QaLifecycleStatus;
  can_publish: boolean;
  critical_failures: string[];
  warnings: string[];
  sub_reports: {
    structure: StructuredQuestionV21;
    translation: TranslationV2Output | null;
    solution: UnifiedSolutionOutput;
  };
}

/**
 * Centralized Validation & Quality Assurance Gate (Priority 1-6).
 * Blocks automatic publication/approval if any critical scientific, structural,
 * answer-key, or bilingual equivalence check fails.
 */
export function runAcademicQaGateV2(input: AcademicQaGateInput): AcademicQaGateResult {
  const criticalFailures: string[] = [];
  const warnings: string[] = [];

  // 1. Structural, Math, Chemical, Match-the-Column & Diagram Validation
  const structure = validateQuestionStructureV21({
    question_id: input.question_id,
    question_type: input.question_type,
    question_en: input.question_en,
    question_hi: input.question_hi,
    statements: input.statements,
    assertion: input.assertion,
    reason: input.reason,
    column_i: input.column_i,
    column_ii: input.column_ii,
    options_en: input.options_en,
    options_hi: input.options_hi,
    images: input.images,
    diagram_metadata: input.diagram_metadata,
    correct_answer: input.correct_answer,
    solution: input.solution_en,
    source_reference: input.source_reference,
  });

  if (structure.formatting_status === "INVALID") {
    criticalFailures.push(...structure.validation_flags);
  } else if (structure.formatting_status === "VALID_WITH_WARNING") {
    warnings.push(...structure.validation_flags);
  }

  // 2. Bilingual Translation Validation (if Hindi provided)
  let translation: TranslationV2Output | null = null;
  if (input.question_hi?.trim()) {
    translation = validateAndNormalizeTranslationV2(
      {
        translation_status: "VERIFIED",
        original_text: input.question_en,
        translated_text: input.question_hi,
      },
      {
        subject: input.subject,
        text: input.question_en,
        sourceLanguage: "EN",
        targetLanguage: "HI",
      }
    );
    if (translation.translation_status === "INVALID") {
      criticalFailures.push(...translation.validation_flags);
    } else if (translation.translation_status === "NEEDS_REVIEW") {
      if (
        translation.validation_flags.some(
          (f) => f.includes("NEGATION_FLIP") || f.includes("NUMERICAL_MISMATCH")
        )
      ) {
        criticalFailures.push(...translation.validation_flags);
      } else {
        warnings.push(...translation.validation_flags);
      }
    }
  } else {
    warnings.push("HINDI_MISSING: Hindi translation is not yet attached.");
  }

  // 3. Solution & Answer-Key Verification
  const solution = validateAndNormalizeV2Output(
    {
      status: "VERIFIED",
      correct_option: input.verified_answer ?? input.correct_answer ?? null,
      solution_en: input.solution_en || "",
      solution_hi: input.solution_hi || "",
      subject: input.subject,
      ncert_reference: null,
      validation_flags: [],
    },
    {
      subject: input.subject,
      statementEn: input.question_en,
      statementHi: input.question_hi || undefined,
      optionsEn: input.options_en,
      optionsHi: input.options_hi || undefined,
      suppliedAnswerKey: input.correct_answer || undefined,
    }
  );

  if (solution.validation_flags.some((f) => f.includes("ANSWER_KEY_CONFLICT"))) {
    criticalFailures.push(...solution.validation_flags.filter((f) => f.includes("ANSWER_KEY_CONFLICT")));
  }
  if (solution.validation_flags.some((f) => f.includes("MISSING_SOLUTION_EN"))) {
    warnings.push("MISSING_SOLUTION_EN: English solution is empty.");
  }

  const canPublish = criticalFailures.length === 0;
  let qaStatus: QaLifecycleStatus = canPublish ? "VERIFIED" : "PENDING_REVIEW";

  if (canPublish && input.requested_target_status) {
    qaStatus = input.requested_target_status;
  } else if (!canPublish && input.requested_target_status === "REJECTED") {
    qaStatus = "REJECTED";
  }

  return {
    qa_status: qaStatus,
    can_publish: canPublish,
    critical_failures: Array.from(new Set(criticalFailures)),
    warnings: Array.from(new Set(warnings)),
    sub_reports: {
      structure,
      translation,
      solution,
    },
  };
}
