import { parseAiJson } from "@/lib/ai/latex-json";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { balanceLatexDelimiters } from "@/lib/questions/academic-solution-validator";
import {
  validateAndNormalizeV2Output,
  type SolutionEngineStatus,
} from "@/lib/solutions/unified-solution-engine";
import {
  validateAndNormalizeTranslationV2,
  type TranslationStatusV2,
} from "@/lib/questions/ncert-hindi-translation-engine-v2";
import {
  executeGeminiInteractive,
  generateUnifiedSolutionV2,
} from "@/lib/questions/gemini-engine";
import { geminiKeyManager, type CostEstimateResult } from "@/lib/ai/gemini-key-manager";

export type PyqAuthenticityStatus =
  | "VERIFIED_ORIGINAL"
  | "VERIFIED_WITH_VARIATION"
  | "UNVERIFIED_SOURCE"
  | "MODIFIED_QUESTION"
  | "DUPLICATE"
  | "INVALID_SOURCE";

export type PyqVerificationStatus =
  | "VERIFIED"
  | "VERIFIED_WITH_CORRECTION"
  | "NEEDS_REVIEW"
  | "UNVERIFIED"
  | "INVALID";

export type PyqFormattingStatus = "VALID" | "NEEDS_CORRECTION" | "INVALID";

export type PyqDuplicateStatus =
  | "UNIQUE"
  | "EXACT_DUPLICATE"
  | "FORMATTING_DIFFERENCE"
  | "TRANSLATION_DIFFERENCE"
  | "MODIFIED_VERSION"
  | "CONCEPTUALLY_SIMILAR";

export type PyqNcertMappingType =
  | "Direct NCERT Statement"
  | "NCERT Concept Based"
  | "NCERT Exemplar Related"
  | "Beyond NCERT"
  | "Source Not Established";

export interface PyqNcertReference {
  mapping_type: PyqNcertMappingType;
  class: string | null;
  subject: string | null;
  chapter: string | null;
  topic: string | null;
  textbook_edition: string | null;
  printed_page: string | number | null;
  pdf_page_index: number | null;
  supporting_excerpt: string | null;
}

export interface PyqAnswerDiscrepancy {
  has_discrepancy: boolean;
  official_answer: string | null;
  verified_answer: string | null;
  final_accepted_answer: string | null;
  notes: string | null;
}

export interface PyqVerificationV2Output {
  question_id: string | null;
  exam_name: string | null;
  exam_year: number | null;
  session: string | null;
  question_number: string | null;
  authenticity_status: PyqAuthenticityStatus;
  original_question: string;
  corrected_question: string | null;
  options: Record<string, string>;
  official_answer: string | null;
  verified_answer: string | null;
  answer_discrepancy: PyqAnswerDiscrepancy;
  solution_status: SolutionEngineStatus;
  hindi_translation_status: TranslationStatusV2;
  ncert_reference: PyqNcertReference | null;
  formatting_status: PyqFormattingStatus;
  duplicate_status: PyqDuplicateStatus;
  evidence_sources: string[];
  verification_status: PyqVerificationStatus;
  validation_flags: string[];
}

export interface PyqVerificationV2Input {
  questionId?: string | null;
  subject: "Physics" | "Chemistry" | "Biology" | string;
  examName?: string | null;
  examYear?: number | null;
  session?: string | null;
  questionNumber?: string | null;
  originalQuestion: string;
  hindiQuestion?: string | null;
  options: Record<string, string>;
  optionsHi?: Record<string, string>;
  officialAnswer?: string | null;
  existingSolutionEn?: string | null;
  existingSolutionHi?: string | null;
  officialSourceExcerpt?: string | null;
  verifiedNcertContext?: string | null;
  duplicateCandidateSnippet?: string | null;
  runSolutionEngine?: boolean;
}

export const PYQ_VERIFICATION_V2_SYSTEM_PROMPT = `You are the Central Previous Year Question Verification Engine of Atomic Pathshala.
You specialize in verifying NEET UG, JEE Main, and JEE Advanced previous year questions.
You are an academic verification engine, NOT a question rewriting engine.

STRICT ACADEMIC INTEGRITY RULES:
1. NEVER invent PYQs, examination years, sessions, question numbers, official answer keys, or NCERT page numbers. Use null for unavailable metadata.
2. NEVER approve a question merely because it already exists in the database or has an answer key.
3. Preserve original examination wording wherever possible. If an OCR/typo correction is essential, keep original_question intact and put the corrected text in corrected_question.
4. NEVER silently overwrite an official answer key. If the independently derived answer conflicts with official_answer, flag answer_discrepancy.has_discrepancy = true and set verification_status = "NEEDS_REVIEW".
5. If the English question is authentic but the Hindi translation has errors, preserve English, set hindi_translation_status = "NEEDS_REVIEW", and NEVER reject an authentic PYQ solely for a translation issue.
6. If no official examination source excerpt is provided and authenticity cannot be confirmed from verified records, set authenticity_status = "UNVERIFIED_SOURCE" and verification_status = "UNVERIFIED" (or "NEEDS_REVIEW").

FINAL OUTPUT CONTRACT:
Return valid machine-readable JSON ONLY (no Markdown fences, no extra prose):
{
  "question_id": "<string or null>",
  "exam_name": "NEET UG | JEE Main | JEE Advanced | null",
  "exam_year": 2023 | null,
  "session": "<string or null>",
  "question_number": "<string or null>",
  "authenticity_status": "VERIFIED_ORIGINAL" | "VERIFIED_WITH_VARIATION" | "UNVERIFIED_SOURCE" | "MODIFIED_QUESTION" | "DUPLICATE" | "INVALID_SOURCE",
  "original_question": "...",
  "corrected_question": null | "...",
  "options": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "official_answer": "A" | "B" | "C" | "D" | null,
  "verified_answer": "A" | "B" | "C" | "D" | null,
  "answer_discrepancy": {
    "has_discrepancy": false,
    "official_answer": null,
    "verified_answer": null,
    "final_accepted_answer": null,
    "notes": null
  },
  "solution_status": "VERIFIED" | "NEEDS_REVIEW" | "INVALID",
  "hindi_translation_status": "VERIFIED" | "NEEDS_REVIEW" | "INVALID",
  "ncert_reference": {
    "mapping_type": "Direct NCERT Statement" | "NCERT Concept Based" | "NCERT Exemplar Related" | "Beyond NCERT" | "Source Not Established",
    "class": "11" | "12" | null,
    "subject": "Physics" | "Chemistry" | "Biology" | null,
    "chapter": "<string or null>",
    "topic": "<string or null>",
    "textbook_edition": "<string or null>",
    "printed_page": null,
    "pdf_page_index": null,
    "supporting_excerpt": null
  },
  "formatting_status": "VALID" | "NEEDS_CORRECTION" | "INVALID",
  "duplicate_status": "UNIQUE" | "EXACT_DUPLICATE" | "FORMATTING_DIFFERENCE" | "TRANSLATION_DIFFERENCE" | "MODIFIED_VERSION" | "CONCEPTUALLY_SIMILAR",
  "evidence_sources": [],
  "verification_status": "VERIFIED" | "VERIFIED_WITH_CORRECTION" | "NEEDS_REVIEW" | "UNVERIFIED" | "INVALID",
  "validation_flags": []
}`;

export function buildPyqVerificationV2Prompt(input: PyqVerificationV2Input): string {
  const lines: string[] = [
    PYQ_VERIFICATION_V2_SYSTEM_PROMPT,
    "",
    "PYQ RECORD TO VERIFY:",
    `Question ID: ${input.questionId ?? "null"}`,
    `Subject: ${input.subject}`,
    `Exam Name: ${input.examName ?? "null"}`,
    `Exam Year: ${input.examYear ?? "null"}`,
    `Session: ${input.session ?? "null"}`,
    `Question Number: ${input.questionNumber ?? "null"}`,
    `Official Answer Key (do not blindly force): ${input.officialAnswer ?? "null"}`,
    `Original Question (English): ${input.originalQuestion}`,
    `Options: ${JSON.stringify(input.options)}`,
  ];

  if (input.hindiQuestion) {
    lines.push(`Hindi Question: ${input.hindiQuestion}`);
  }
  if (input.existingSolutionEn) {
    lines.push(`Existing Solution (EN): ${input.existingSolutionEn}`);
  }
  if (input.existingSolutionHi) {
    lines.push(`Existing Solution (HI): ${input.existingSolutionHi}`);
  }
  if (input.officialSourceExcerpt) {
    lines.push(`Official Examination Source Excerpt:\n${input.officialSourceExcerpt}`);
  }
  if (input.verifiedNcertContext) {
    lines.push(`Verified NCERT Context:\n${input.verifiedNcertContext}`);
  }
  if (input.duplicateCandidateSnippet) {
    lines.push(`Potential Duplicate Candidate in DB:\n${input.duplicateCandidateSnippet}`);
  }

  lines.push("", "Return ONLY the JSON object matching the Final Output Contract.");
  return lines.join("\n");
}

function normalizeAnswerKey(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return null;
  const match = trimmed.match(/^\(?([A-Da-d])\)?$/);
  return match?.[1] ? match[1].toUpperCase() : trimmed;
}

/**
 * Deterministic academic integrity & cross-engine validation for PYQ Verification V2.
 */
export function validatePyqVerificationV2Output(
  raw: unknown,
  input: PyqVerificationV2Input
): PyqVerificationV2Output {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flags: string[] = Array.isArray(data.validation_flags)
    ? data.validation_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];

  const officialAnswer = normalizeAnswerKey(input.officialAnswer ?? data.official_answer);
  const verifiedAnswer = normalizeAnswerKey(data.verified_answer);
  const hasDiscrepancy = Boolean(
    officialAnswer && verifiedAnswer && officialAnswer.toUpperCase() !== verifiedAnswer.toUpperCase()
  );

  if (hasDiscrepancy) {
    flags.push(
      `ANSWER_DISCREPANCY: Official key (${officialAnswer}) conflicts with independently verified answer (${verifiedAnswer}).`
    );
  }

  // Validate Hindi translation using NCERT Hindi Translation Engine V2 rules
  let hindiStatus: TranslationStatusV2 = "VERIFIED";
  if (input.hindiQuestion?.trim()) {
    const hiCheck = validateAndNormalizeTranslationV2(
      {
        translation_status: data.hindi_translation_status || "VERIFIED",
        original_text: input.originalQuestion,
        translated_text: input.hindiQuestion,
      },
      {
        subject: input.subject,
        text: input.originalQuestion,
        sourceLanguage: "EN",
        targetLanguage: "HI",
      }
    );
    hindiStatus = hiCheck.translation_status;
    flags.push(...hiCheck.validation_flags.map((f) => `HINDI_${f}`));
  } else {
    hindiStatus = "NEEDS_REVIEW";
    flags.push("HINDI_MISSING: No Hindi translation provided for PYQ.");
  }

  // Validate existing solution if provided
  let solutionStatus: SolutionEngineStatus = "VERIFIED";
  const rawSolStatus = String(data.solution_status || "").toUpperCase();
  if (rawSolStatus === "INVALID" || rawSolStatus === "NEEDS_REVIEW" || rawSolStatus === "VERIFIED") {
    solutionStatus = rawSolStatus as SolutionEngineStatus;
  }
  if (input.existingSolutionEn) {
    const solCheck = validateAndNormalizeV2Output(
      {
        status: solutionStatus,
        correct_option: verifiedAnswer ?? officialAnswer,
        solution_en: input.existingSolutionEn,
        solution_hi: input.existingSolutionHi || "",
        subject: input.subject,
      },
      {
        subject: input.subject,
        statementEn: input.originalQuestion,
        optionsEn: input.options,
        suppliedAnswerKey: officialAnswer ?? undefined,
      }
    );
    solutionStatus = solCheck.status;
    flags.push(...solCheck.validation_flags);
  }

  // Formatting & LaTeX integrity check
  const origBalanced = balanceLatexDelimiters(input.originalQuestion);
  const formattingNeedsFix = origBalanced !== input.originalQuestion;
  const formattingStatus: PyqFormattingStatus = formattingNeedsFix
    ? "NEEDS_CORRECTION"
    : ((data.formatting_status as PyqFormattingStatus) || "VALID");

  // Authenticity status (never fabricate verified original without metadata/source)
  let authenticityStatus = (String(data.authenticity_status || "UNVERIFIED_SOURCE").toUpperCase() as PyqAuthenticityStatus);
  const validAuth: PyqAuthenticityStatus[] = [
    "VERIFIED_ORIGINAL",
    "VERIFIED_WITH_VARIATION",
    "UNVERIFIED_SOURCE",
    "MODIFIED_QUESTION",
    "DUPLICATE",
    "INVALID_SOURCE",
  ];
  if (!validAuth.includes(authenticityStatus)) {
    authenticityStatus = "UNVERIFIED_SOURCE";
  }
  if (!input.officialSourceExcerpt && !input.examName && !input.examYear && authenticityStatus === "VERIFIED_ORIGINAL") {
    authenticityStatus = "UNVERIFIED_SOURCE";
    flags.push("UNVERIFIED_SOURCE: Missing exam metadata and official source excerpt.");
  }

  // Overall verification status (Section 11)
  let verificationStatus: PyqVerificationStatus = "VERIFIED";
  if (authenticityStatus === "INVALID_SOURCE") {
    verificationStatus = "INVALID";
  } else if (hasDiscrepancy || solutionStatus !== "VERIFIED") {
    verificationStatus = "NEEDS_REVIEW";
  } else if (authenticityStatus === "UNVERIFIED_SOURCE") {
    verificationStatus = "UNVERIFIED";
  } else if (hindiStatus !== "VERIFIED" || formattingStatus !== "VALID" || data.corrected_question) {
    verificationStatus = "VERIFIED_WITH_CORRECTION";
  }

  const rawNcert = (data.ncert_reference && typeof data.ncert_reference === "object"
    ? data.ncert_reference
    : null) as Record<string, unknown> | null;

  const ncertReference: PyqNcertReference | null = rawNcert
    ? {
        mapping_type: (String(rawNcert.mapping_type || "Source Not Established") as PyqNcertMappingType),
        class: rawNcert.class ? String(rawNcert.class) : null,
        subject: rawNcert.subject ? String(rawNcert.subject) : null,
        chapter: rawNcert.chapter ? String(rawNcert.chapter) : null,
        topic: rawNcert.topic ? String(rawNcert.topic) : null,
        textbook_edition: rawNcert.textbook_edition ? String(rawNcert.textbook_edition) : null,
        printed_page:
          rawNcert.printed_page === null || rawNcert.printed_page === undefined
            ? null
            : (rawNcert.printed_page as string | number),
        pdf_page_index: typeof rawNcert.pdf_page_index === "number" ? rawNcert.pdf_page_index : null,
        supporting_excerpt: rawNcert.supporting_excerpt ? String(rawNcert.supporting_excerpt) : null,
      }
    : null;

  const cleanOptions: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.options || {})) {
    cleanOptions[k.toUpperCase()] = normalizeCleanSolution(String(v ?? "")).trim();
  }

  return {
    question_id: input.questionId ?? (data.question_id ? String(data.question_id) : null),
    exam_name: input.examName ?? (data.exam_name ? String(data.exam_name) : null),
    exam_year: input.examYear ?? (typeof data.exam_year === "number" ? data.exam_year : null),
    session: input.session ?? (data.session ? String(data.session) : null),
    question_number: input.questionNumber ?? (data.question_number ? String(data.question_number) : null),
    authenticity_status: authenticityStatus,
    original_question: input.originalQuestion,
    corrected_question: data.corrected_question
      ? normalizeCleanSolution(String(data.corrected_question)).trim()
      : null,
    options: cleanOptions,
    official_answer: officialAnswer,
    verified_answer: verifiedAnswer,
    answer_discrepancy: {
      has_discrepancy: hasDiscrepancy,
      official_answer: officialAnswer,
      verified_answer: verifiedAnswer,
      final_accepted_answer: hasDiscrepancy ? null : verifiedAnswer ?? officialAnswer,
      notes: hasDiscrepancy
        ? `Official key (${officialAnswer}) conflicts with verified answer (${verifiedAnswer}).`
        : null,
    },
    solution_status: solutionStatus,
    hindi_translation_status: hindiStatus,
    ncert_reference: ncertReference,
    formatting_status: formattingStatus,
    duplicate_status: (String(data.duplicate_status || "UNIQUE").toUpperCase() as PyqDuplicateStatus),
    evidence_sources: Array.isArray(data.evidence_sources)
      ? data.evidence_sources.map((s) => String(s).trim()).filter(Boolean)
      : [],
    verification_status: verificationStatus,
    validation_flags: Array.from(new Set(flags)),
  };
}

export function parsePyqVerificationV2Response(
  rawText: string,
  input: PyqVerificationV2Input
): PyqVerificationV2Output {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = parseAiJson<Record<string, unknown>>(cleaned);
  return validatePyqVerificationV2Output(parsed, input);
}

export async function verifyPyqV2(
  input: PyqVerificationV2Input
): Promise<PyqVerificationV2Output & { costEstimate?: CostEstimateResult }> {
  const result = await executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = buildPyqVerificationV2Prompt(input);
    const response = await model.generateContent(prompt);
    const rawText = response.response.text();
    const verified = parsePyqVerificationV2Response(rawText, input);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(rawText.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return { ...verified, costEstimate };
  });

  if (input.runSolutionEngine) {
    const sol = await generateUnifiedSolutionV2({
      subject: input.subject,
      statementEn: result.corrected_question || result.original_question,
      statementHi: input.hindiQuestion ?? undefined,
      optionsEn: result.options,
      optionsHi: input.optionsHi,
      suppliedAnswerKey: result.official_answer ?? undefined,
      verifiedNcertContext: input.verifiedNcertContext ?? undefined,
      sourceModule: "PYQ Verification",
    });

    const mergedFlags = Array.from(new Set([...result.validation_flags, ...sol.validation_flags]));
    const hasDiscrepancy = Boolean(
      result.official_answer &&
        sol.correct_option &&
        result.official_answer.toUpperCase() !== sol.correct_option.toUpperCase()
    );

    return {
      ...result,
      verified_answer: sol.correct_option ?? result.verified_answer,
      solution_status: sol.status,
      answer_discrepancy: {
        has_discrepancy: hasDiscrepancy,
        official_answer: result.official_answer,
        verified_answer: sol.correct_option ?? result.verified_answer,
        final_accepted_answer: hasDiscrepancy ? null : sol.correct_option ?? result.official_answer,
        notes: hasDiscrepancy
          ? `Official key (${result.official_answer}) conflicts with Unified Solution Engine answer (${sol.correct_option}).`
          : null,
      },
      verification_status: hasDiscrepancy || sol.status !== "VERIFIED" ? "NEEDS_REVIEW" : result.verification_status,
      validation_flags: mergedFlags,
    };
  }

  return result;
}
