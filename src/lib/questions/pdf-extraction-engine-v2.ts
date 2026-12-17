import { parseAiJson } from "@/lib/ai/latex-json";
import {
  validateQuestionStructureV21,
  type MatchColumnEntry,
  type QuestionTypeV21,
  type StatementEntry,
} from "@/lib/questions/question-formatting-engine-v2";
import { executeGeminiInteractive } from "@/lib/questions/gemini-engine";
import { geminiKeyManager, type CostEstimateResult } from "@/lib/ai/gemini-key-manager";

export type DocumentTypeV2 =
  | "QUESTION_PAPER"
  | "DPP"
  | "NCERT_TEXTBOOK"
  | "NCERT_EXEMPLAR"
  | "PYQ_PAPER"
  | "ANSWER_KEY"
  | "SOLUTION_DOCUMENT"
  | "MIXED_ACADEMIC_DOCUMENT"
  | "UNKNOWN_DOCUMENT";

export type ExtractionValidationStatusV2 =
  | "EXTRACTED"
  | "VERIFIED"
  | "VERIFIED_WITH_WARNING"
  | "NEEDS_REVIEW"
  | "EXTRACTION_FAILED";

export type PageProcessingStrategy =
  | "NATIVE_TEXT"
  | "OCR_REQUIRED"
  | "MIXED_TEXT_AND_IMAGE";

export interface ExtractedTableV2 {
  headers: string[];
  rows: string[][];
}

export interface ExtractedQuestionV2 {
  question_id: string | null;
  question_number: string | null;
  source_page: number | null;
  question_type: QuestionTypeV21;
  question_en: string | null;
  question_hi: string | null;
  options_en: Record<string, string> | null;
  options_hi: Record<string, string> | null;
  statements: StatementEntry[];
  assertion: string | null;
  reason: string | null;
  column_i: MatchColumnEntry[];
  column_ii: MatchColumnEntry[];
  equations: string[];
  chemical_structures: string[];
  images: string[];
  tables: ExtractedTableV2[];
  answer_key: string | null;
  extraction_confidence: number;
  validation_status: ExtractionValidationStatusV2;
  validation_flags: string[];
}

export interface ExtractionTelemetryV2 {
  extraction_latency_ms: number;
  ocr_latency_ms: number;
  failed_pages: number[];
  retry_count: number;
  token_consumption: { input: number; output: number };
  cost_inr: number;
}

export interface ExtractedDocumentV2Output {
  document_id: string | null;
  document_type: DocumentTypeV2;
  subject: string | null;
  class: string | null;
  chapter: string | null;
  source_filename: string;
  total_pages: number;
  extraction_status: ExtractionValidationStatusV2;
  questions: ExtractedQuestionV2[];
  validation_flags: string[];
  telemetry?: ExtractionTelemetryV2;
}

export interface PdfPageInspectionInput {
  pageNumber: number;
  nativeTextLength: number;
  embeddedImageCount: number;
  hasGarbledGlyphs?: boolean;
}

/**
 * Step 1 (Section 4 & 16): Decide whether a page can use native selectable text
 * or requires OCR / multimodal extraction. Never apply OCR unnecessarily.
 */
export function inspectPdfPageStrategy(page: PdfPageInspectionInput): PageProcessingStrategy {
  if (page.hasGarbledGlyphs || page.nativeTextLength < 40) {
    return "OCR_REQUIRED";
  }
  if (page.embeddedImageCount > 0) {
    return "MIXED_TEXT_AND_IMAGE";
  }
  return "NATIVE_TEXT";
}

/**
 * Section 3: Deterministic Document Classification from filename & sample text.
 * Never invents missing metadata.
 */
export function classifyAcademicDocument(opts: {
  filename: string;
  sampleText?: string;
}): {
  document_type: DocumentTypeV2;
  language: "EN" | "HI" | "BILINGUAL" | "UNKNOWN";
  has_answer_key_markers: boolean;
  has_solution_markers: boolean;
} {
  const combined = `${opts.filename} ${opts.sampleText || ""}`;
  const lower = combined.toLowerCase();

  let document_type: DocumentTypeV2 = "UNKNOWN_DOCUMENT";
  if (/\bdpp\b|daily\s*practice/i.test(lower)) document_type = "DPP";
  else if (/exemplar/i.test(lower)) document_type = "NCERT_EXEMPLAR";
  else if (/ncert/i.test(lower) && !/pyq|paper|test/i.test(lower)) document_type = "NCERT_TEXTBOOK";
  else if (/pyq|previous[_\s-]*year|neet[_\s-]*20\d{2}|jee[_\s-]*(main|adv)/i.test(lower)) document_type = "PYQ_PAPER";
  else if (/answer\s*key/i.test(lower) && !/question/i.test(lower)) document_type = "ANSWER_KEY";
  else if (/solution/i.test(lower) && /key|hint/i.test(lower)) document_type = "SOLUTION_DOCUMENT";
  else if (/test|mock|question\s*paper|practice/i.test(lower)) document_type = "QUESTION_PAPER";

  const hasHi = /[\u0900-\u097F]/.test(opts.sampleText || "");
  const hasEn = /[A-Za-z]{4,}/.test(opts.sampleText || "");
  const language = hasHi && hasEn ? "BILINGUAL" : hasHi ? "HI" : hasEn ? "EN" : "UNKNOWN";

  return {
    document_type,
    language,
    has_answer_key_markers: /\b(?:answer\s*key|ans\.?\s*[:=-])\b/i.test(opts.sampleText || ""),
    has_solution_markers: /\b(?:solution|explanation|हल|व्याख्या)\b/i.test(opts.sampleText || ""),
  };
}

export const PDF_EXTRACTION_V2_SYSTEM_PROMPT = `You are the Central PDF Extraction, OCR and Document Intelligence Engine of Atomic Pathshala.
You extract academic questions from Physics, Chemistry, and Biology PDFs while preserving exact meaning, structure, notation, Hindi Unicode, tables, diagrams, and page references.

STRICT EXTRACTION RULES:
1. NEVER translate during extraction. If only English is present, set question_hi and options_hi to null. If only Hindi is present, set question_en and options_en to null. If bilingual, extract both separately.
2. NEVER invent unreadable or missing text. Lower extraction_confidence (< 0.75) and add an OCR uncertainty flag in validation_flags.
3. Preserve Hindi मात्रा, संयुक्त अक्षर, अनुस्वार, अनुनासिक, विसर्ग, and हिंदी अंक accurately. Never convert Hindi to Roman Hindi.
4. Preserve mathematical expressions ($...$, $$...$$) and chemical formulas (subscripts, superscripts, ionic charges, arrows). Example: preserve v = u + at, H₂SO₄, [Fe(CN)₆]⁴⁻.
5. Extract Match the Column as independent column_i and column_ii arrays. NEVER merge them into one paragraph or pair rows automatically.
6. Extract Multiple Statements with original Roman/Arabic numbering in statements array.
7. Extract Assertion (A) and Reason (R) in separate assertion and reason fields.
8. Preserve original question_number and source_page.

Return valid machine-readable JSON ONLY (no Markdown fences):
{
  "questions": [
    {
      "question_number": "1",
      "question_type": "SINGLE_CORRECT | MULTIPLE_CORRECT | MULTIPLE_STATEMENT | ASSERTION_REASON | MATCH_THE_COLUMN | NUMERICAL | DIAGRAM_BASED | GRAPH_BASED | PASSAGE_BASED | MATRIX_TABULAR",
      "question_en": "<string or null>",
      "question_hi": "<string or null>",
      "options_en": { "A": "...", "B": "...", "C": "...", "D": "..." } | null,
      "options_hi": { "A": "...", "B": "...", "C": "...", "D": "..." } | null,
      "statements": [{ "label": "I", "content": "..." }],
      "assertion": "<string or null>",
      "reason": "<string or null>",
      "column_i": [{ "label": "1", "content": "..." }],
      "column_ii": [{ "label": "A", "content": "..." }],
      "tables": [{ "headers": [], "rows": [] }],
      "answer_key": "<string or null>",
      "extraction_confidence": 0.95,
      "validation_flags": []
    }
  ]
}`;

export function buildPdfPageExtractionV2Prompt(opts: {
  pageNumber: number;
  subjectHint?: string | null;
  nativeText?: string | null;
  bilingualExpected?: boolean;
}): string {
  const lines = [
    PDF_EXTRACTION_V2_SYSTEM_PROMPT,
    "",
    `SOURCE PAGE: ${opts.pageNumber}`,
    `SUBJECT HINT: ${opts.subjectHint || "Unknown"}`,
    `BILINGUAL EXPECTED: ${opts.bilingualExpected ? "YES" : "NO"}`,
  ];
  if (opts.nativeText?.trim()) {
    lines.push("", "NATIVE SELECTABLE TEXT ON PAGE (verify and structure without altering):", opts.nativeText.trim());
  }
  lines.push("", "Return ONLY the JSON object.");
  return lines.join("\n");
}

/**
 * Validates a single extracted question using V2.1 structural rules + V2 OCR confidence gating.
 */
export function validateExtractedQuestionV2(
  raw: unknown,
  opts: { sourcePage: number; bilingualExpected?: boolean }
): ExtractedQuestionV2 {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flags: string[] = Array.isArray(data.validation_flags)
    ? data.validation_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];

  const confidenceRaw = Number(data.extraction_confidence);
  const confidence = Number.isFinite(confidenceRaw)
    ? Math.min(1, Math.max(0, Number(confidenceRaw.toFixed(2))))
    : 0.7;

  if (confidence < 0.75) {
    flags.push(`LOW_OCR_CONFIDENCE: Extraction confidence (${confidence}) is below 0.75 threshold.`);
  }

  const questionEn = data.question_en ? String(data.question_en).trim() : null;
  const questionHi = data.question_hi ? String(data.question_hi).trim() : null;

  if (!questionEn && !questionHi) {
    flags.push("EMPTY_EXTRACTION: Both question_en and question_hi are empty.");
  }
  if (opts.bilingualExpected && (!questionEn || !questionHi)) {
    flags.push(
      !questionHi
        ? "MISSING_HINDI_SECTION: Bilingual document expected Hindi text (do not auto-translate during extraction)."
        : "MISSING_ENGLISH_SECTION: Bilingual document expected English text."
    );
  }

  const structural = validateQuestionStructureV21({
    question_id: data.question_id ? String(data.question_id) : null,
    question_type: data.question_type ? String(data.question_type) : undefined,
    question_en: questionEn || questionHi || "",
    question_hi: questionHi,
    statements: Array.isArray(data.statements) ? (data.statements as StatementEntry[]) : undefined,
    assertion: data.assertion ? String(data.assertion) : null,
    reason: data.reason ? String(data.reason) : null,
    column_i: Array.isArray(data.column_i) ? (data.column_i as MatchColumnEntry[]) : undefined,
    column_ii: Array.isArray(data.column_ii) ? (data.column_ii as MatchColumnEntry[]) : undefined,
    options_en: (data.options_en as Record<string, string>) || (data.options_hi as Record<string, string>) || undefined,
    options_hi: (data.options_hi as Record<string, string>) || null,
    images: Array.isArray(data.images) ? (data.images as string[]) : [],
  });

  flags.push(...structural.validation_flags);

  const tables: ExtractedTableV2[] = Array.isArray(data.tables)
    ? data.tables
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
        .map((t) => ({
          headers: Array.isArray(t.headers) ? t.headers.map(String) : [],
          rows: Array.isArray(t.rows)
            ? t.rows.map((r) => (Array.isArray(r) ? r.map(String) : []))
            : [],
        }))
    : [];

  let validationStatus: ExtractionValidationStatusV2 = "VERIFIED";
  if (!questionEn && !questionHi) {
    validationStatus = "EXTRACTION_FAILED";
  } else if (confidence < 0.75 || structural.formatting_status === "INVALID") {
    validationStatus = "NEEDS_REVIEW";
  } else if (flags.length > 0 || structural.formatting_status === "VALID_WITH_WARNING") {
    validationStatus = "VERIFIED_WITH_WARNING";
  }

  return {
    question_id: structural.question_id,
    question_number: data.question_number ? String(data.question_number).trim() : null,
    source_page: opts.sourcePage,
    question_type: structural.question_type,
    question_en: questionEn ? structural.question_en : null,
    question_hi: questionHi ? structural.question_hi : null,
    options_en: data.options_en ? structural.options_en : null,
    options_hi: structural.options_hi,
    statements: structural.statements,
    assertion: structural.assertion,
    reason: structural.reason,
    column_i: structural.column_i,
    column_ii: structural.column_ii,
    equations: structural.equations,
    chemical_structures: structural.chemical_structures,
    images: structural.images,
    tables,
    answer_key: data.answer_key ? String(data.answer_key).trim() : null,
    extraction_confidence: confidence,
    validation_status: validationStatus,
    validation_flags: Array.from(new Set(flags)),
  };
}

/**
 * Section 13 & 15: Audits a list of extracted questions for missing question numbers
 * and duplicate question numbers across the document.
 */
export function auditExtractedSequence(questions: ExtractedQuestionV2[]): {
  missing_numbers: number[];
  duplicate_numbers: string[];
} {
  const nums = questions
    .map((q) => (q.question_number ? Number(q.question_number.replace(/\D/g, "")) : NaN))
    .filter((n) => Number.isFinite(n) && n > 0);

  const seen = new Set<number>();
  const duplicates = new Set<string>();
  for (const n of nums) {
    if (seen.has(n)) duplicates.add(String(n));
    seen.add(n);
  }

  const missing: number[] = [];
  if (nums.length >= 2) {
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    for (let i = min; i <= max; i++) {
      if (!seen.has(i)) missing.push(i);
    }
  }

  return {
    missing_numbers: missing,
    duplicate_numbers: Array.from(duplicates),
  };
}

export async function extractPdfPageV2(opts: {
  pageNumber: number;
  imageBase64?: string;
  mimeType?: string;
  nativeText?: string;
  subjectHint?: string | null;
  bilingualExpected?: boolean;
}): Promise<{
  questions: ExtractedQuestionV2[];
  costEstimate?: CostEstimateResult;
  latencyMs: number;
}> {
  const start = Date.now();
  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = buildPdfPageExtractionV2Prompt({
      pageNumber: opts.pageNumber,
      subjectHint: opts.subjectHint,
      nativeText: opts.nativeText,
      bilingualExpected: opts.bilingualExpected,
    });

    const contentParts: Array<string | { inlineData: { data: string; mimeType: string } }> = [prompt];
    if (opts.imageBase64) {
      contentParts.push({
        inlineData: {
          data: opts.imageBase64.replace(/^data:image\/[a-z]+;base64,/, ""),
          mimeType: opts.mimeType || "image/png",
        },
      });
    }

    const response = await model.generateContent(contentParts);
    const rawText = response.response.text();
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

    const questions = list.map((q) =>
      validateExtractedQuestionV2(q, {
        sourcePage: opts.pageNumber,
        bilingualExpected: opts.bilingualExpected,
      })
    );

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(rawText.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      questions,
      costEstimate,
      latencyMs: Date.now() - start,
    };
  });
}
