import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { balanceLatexDelimiters } from "@/lib/questions/academic-solution-validator";

export type QuestionTypeV21 =
  | "SINGLE_CORRECT"
  | "MULTIPLE_CORRECT"
  | "MULTIPLE_STATEMENT"
  | "ASSERTION_REASON"
  | "MATCH_THE_COLUMN"
  | "NUMERICAL"
  | "DIAGRAM_BASED"
  | "GRAPH_BASED"
  | "PASSAGE_BASED"
  | "MATRIX_TABULAR";

export type FormattingStatusV21 =
  | "VALID"
  | "VALID_WITH_WARNING"
  | "NEEDS_REVIEW"
  | "INVALID";

export interface MatchColumnEntry {
  label: string;
  content: string;
}

export interface StatementEntry {
  label: string;
  content: string;
}

export interface DiagramMetadataV21 {
  image_url: string;
  question_id?: string | null;
  width?: number | null;
  height?: number | null;
  aspect_ratio?: number | null;
  caption?: string | null;
  order?: number;
}

export interface StructuredQuestionV21 {
  question_id: string | null;
  question_type: QuestionTypeV21;
  question_en: string;
  question_hi: string | null;
  statements: StatementEntry[];
  assertion: string | null;
  reason: string | null;
  column_i: MatchColumnEntry[];
  column_ii: MatchColumnEntry[];
  options_en: Record<string, string>;
  options_hi: Record<string, string> | null;
  equations: string[];
  chemical_structures: string[];
  images: string[];
  diagram_metadata: DiagramMetadataV21[];
  correct_answer: string | string[] | null;
  solution: string | null;
  source_reference: string | null;
  formatting_status: FormattingStatusV21;
  validation_flags: string[];
}

export interface ValidateQuestionStructureInput {
  question_id?: string | null;
  question_type?: QuestionTypeV21 | string;
  question_en: string;
  question_hi?: string | null;
  statements?: Array<StatementEntry | string>;
  assertion?: string | null;
  reason?: string | null;
  column_i?: MatchColumnEntry[];
  column_ii?: MatchColumnEntry[];
  options_en?: Record<string, string>;
  options_hi?: Record<string, string> | null;
  images?: string[];
  diagram_metadata?: DiagramMetadataV21[];
  correct_answer?: string | string[] | null;
  solution?: string | null;
  source_reference?: string | null;
}

const ROMAN_NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

export function normalizeQuestionTypeV21(raw?: string): QuestionTypeV21 {
  const upper = (raw || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (upper.includes("MATCH")) return "MATCH_THE_COLUMN";
  if (upper.includes("ASSERTION")) return "ASSERTION_REASON";
  if (upper.includes("STATEMENT")) return "MULTIPLE_STATEMENT";
  if (upper.includes("MULTI") && upper.includes("CORRECT")) return "MULTIPLE_CORRECT";
  if (upper.includes("NUMERICAL") || upper.includes("INTEGER")) return "NUMERICAL";
  if (upper.includes("DIAGRAM")) return "DIAGRAM_BASED";
  if (upper.includes("GRAPH")) return "GRAPH_BASED";
  if (upper.includes("PASSAGE") || upper.includes("CASE")) return "PASSAGE_BASED";
  if (upper.includes("MATRIX") || upper.includes("TABLE") || upper.includes("TABULAR")) return "MATRIX_TABULAR";
  return "SINGLE_CORRECT";
}

function hasBalancedBraces(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && (text[i + 1] === "{" || text[i + 1] === "}")) {
      i++;
      continue;
    }
    if (text[i] === "{") depth++;
    if (text[i] === "}") {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

export function extractEquationsAndChemicalStructures(text: string): {
  equations: string[];
  chemical_structures: string[];
} {
  const equations = Array.from(new Set(text.match(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g) || []));
  const chemical_structures = equations.filter((eq) =>
    /\\text\{|->|⇌|⇄|\\rightarrow|\\rightleftharpoons|_\{?\d\}?|\^\{?\d?[+-]\}?/.test(eq)
  );
  return { equations, chemical_structures };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders Column I and Column II as a mandatory horizontal side-by-side two-column CSS Grid
 * for Desktop and A4 PDF layouts (Section 5 & Section 11). Never stacks vertically.
 */
export function renderMatchTheColumnSideBySideHtml(
  columnI: MatchColumnEntry[],
  columnII: MatchColumnEntry[],
  opts?: { col1Title?: string; col2Title?: string; isHindi?: boolean }
): string {
  const title1 = escapeHtml(opts?.col1Title || (opts?.isHindi ? "स्तंभ I" : "Column I"));
  const title2 = escapeHtml(opts?.col2Title || (opts?.isHindi ? "स्तंभ II" : "Column II"));

  const renderItems = (items: MatchColumnEntry[]) =>
    items
      .map(
        (item) =>
          `<div class="ap-match-row" style="display:flex;gap:6px;align-items:flex-start;margin-bottom:4px;word-break:break-word;">` +
          `<span class="ap-match-label" style="font-weight:700;flex-shrink:0;">${escapeHtml(item.label)}.</span>` +
          `<span class="ap-match-content" style="min-width:0;">${escapeHtml(item.content)}</span>` +
          `</div>`
      )
      .join("");

  return (
    `<div class="ap-match-grid" style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:start;width:100%;break-inside:avoid;page-break-inside:avoid;">` +
    `<div class="ap-match-col-i" style="min-width:0;">` +
    `<div class="ap-match-heading" style="font-weight:700;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin-bottom:6px;">${title1}</div>` +
    `${renderItems(columnI)}` +
    `</div>` +
    `<div class="ap-match-col-ii" style="min-width:0;">` +
    `<div class="ap-match-heading" style="font-weight:700;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin-bottom:6px;">${title2}</div>` +
    `${renderItems(columnII)}` +
    `</div>` +
    `</div>`
  );
}

/**
 * Validates and normalizes a question against the V2.1 Structural Data Standard (Section 12 & 13).
 */
export function validateQuestionStructureV21(
  input: ValidateQuestionStructureInput
): StructuredQuestionV21 {
  const flags: string[] = [];
  let hasCritical = false;
  let hasWarning = false;

  const questionType = normalizeQuestionTypeV21(input.question_type);
  const questionEn = balanceLatexDelimiters(normalizeCleanSolution(input.question_en || "").trim());
  const questionHi = input.question_hi?.trim()
    ? balanceLatexDelimiters(normalizeCleanSolution(input.question_hi).trim())
    : null;

  if (!questionEn) {
    flags.push("MISSING_QUESTION_EN: English question stem is empty.");
    hasCritical = true;
  }

  // Math / brace check
  const allTexts = [questionEn, questionHi || ""];
  for (const t of allTexts) {
    if (t && !hasBalancedBraces(t)) {
      flags.push("BROKEN_EQUATION: Unbalanced LaTeX braces '{' / '}' detected.");
      hasCritical = true;
    }
  }

  // Statements validation (preserve Roman numerals)
  const statements: StatementEntry[] = (input.statements || []).map((st, idx) => {
    if (typeof st === "string") {
      return {
        label: ROMAN_NUMERALS[idx] || String(idx + 1),
        content: balanceLatexDelimiters(normalizeCleanSolution(st).trim()),
      };
    }
    return {
      label: String(st.label || ROMAN_NUMERALS[idx] || idx + 1).trim(),
      content: balanceLatexDelimiters(normalizeCleanSolution(st.content || "").trim()),
    };
  });

  if (questionType === "MULTIPLE_STATEMENT" && statements.length < 2) {
    flags.push("INVALID_STATEMENTS: MULTIPLE_STATEMENT question requires at least 2 structured statements.");
    hasCritical = true;
  }

  // Assertion-Reason validation
  const assertion = input.assertion?.trim()
    ? balanceLatexDelimiters(normalizeCleanSolution(input.assertion).trim())
    : null;
  const reason = input.reason?.trim()
    ? balanceLatexDelimiters(normalizeCleanSolution(input.reason).trim())
    : null;

  if (questionType === "ASSERTION_REASON" && (!assertion || !reason)) {
    flags.push("INVALID_ASSERTION_REASON: Assertion (A) and Reason (R) must be stored as separate non-empty fields.");
    hasCritical = true;
  }

  // Match the Column validation
  const columnI: MatchColumnEntry[] = (input.column_i || []).map((c, idx) => ({
    label: String(c.label || idx + 1).trim(),
    content: balanceLatexDelimiters(normalizeCleanSolution(c.content || "").trim()),
  }));
  const columnII: MatchColumnEntry[] = (input.column_ii || []).map((c, idx) => ({
    label: String(c.label || String.fromCharCode(65 + idx)).trim(),
    content: balanceLatexDelimiters(normalizeCleanSolution(c.content || "").trim()),
  }));

  if (questionType === "MATCH_THE_COLUMN") {
    if (columnI.length === 0 || columnII.length === 0) {
      flags.push("MISSING_MATCH_COLUMNS: MATCH_THE_COLUMN requires non-empty column_i and column_ii arrays.");
      hasCritical = true;
    } else {
      const labelsI = columnI.map((c) => c.label.toLowerCase());
      const labelsII = columnII.map((c) => c.label.toLowerCase());
      if (new Set(labelsI).size < labelsI.length || new Set(labelsII).size < labelsII.length) {
        flags.push("DUPLICATE_MATCH_LABELS: Duplicate labels found in column_i or column_ii.");
        hasCritical = true;
      }
      if (columnI.some((c) => !c.content) || columnII.some((c) => !c.content)) {
        flags.push("EMPTY_MATCH_ENTRY: One or more matching entries have empty content.");
        hasCritical = true;
      }
    }
  }

  // Options validation
  const optionsEn: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.options_en || {})) {
    optionsEn[k.toUpperCase()] = balanceLatexDelimiters(normalizeCleanSolution(String(v ?? "")).trim());
  }

  if (questionType !== "NUMERICAL") {
    const reqKeys = ["A", "B", "C", "D"];
    const missingOpts = reqKeys.filter((k) => !optionsEn[k]);
    if (missingOpts.length > 0) {
      flags.push(`MISSING_OPTION: Missing English option(s): ${missingOpts.join(", ")}.`);
      hasCritical = true;
    }
  }

  let optionsHi: Record<string, string> | null = null;
  if (input.options_hi) {
    optionsHi = {};
    for (const [k, v] of Object.entries(input.options_hi)) {
      optionsHi[k.toUpperCase()] = balanceLatexDelimiters(normalizeCleanSolution(String(v ?? "")).trim());
    }
  }

  // Diagram / Image validation
  const images = (input.images || []).filter(Boolean);
  const diagramMeta: DiagramMetadataV21[] = (input.diagram_metadata || []).map((d, idx) => ({
    ...d,
    question_id: d.question_id ?? input.question_id ?? null,
    aspect_ratio:
      d.aspect_ratio ??
      (d.width && d.height && d.height > 0 ? Number((d.width / d.height).toFixed(3)) : null),
    order: d.order ?? idx + 1,
  }));

  if ((questionType === "DIAGRAM_BASED" || questionType === "GRAPH_BASED") && images.length === 0 && diagramMeta.length === 0) {
    flags.push(`MISSING_DIAGRAM: ${questionType} question has no attached image or diagram metadata.`);
    hasWarning = true;
  }

  if (questionHi && !/[\u0900-\u097F]/.test(questionHi)) {
    flags.push("UNREADABLE_HINDI_TEXT: question_hi does not contain Devanagari characters.");
    hasWarning = true;
  }

  const combinedForExtraction = [
    questionEn,
    ...statements.map((s) => s.content),
    assertion || "",
    reason || "",
    ...columnI.map((c) => c.content),
    ...columnII.map((c) => c.content),
    ...Object.values(optionsEn),
  ].join("\n");

  const { equations, chemical_structures } = extractEquationsAndChemicalStructures(combinedForExtraction);

  const formattingStatus: FormattingStatusV21 = hasCritical
    ? "INVALID"
    : hasWarning
    ? "VALID_WITH_WARNING"
    : "VALID";

  return {
    question_id: input.question_id ?? null,
    question_type: questionType,
    question_en: questionEn,
    question_hi: questionHi,
    statements,
    assertion,
    reason,
    column_i: columnI,
    column_ii: columnII,
    options_en: optionsEn,
    options_hi: optionsHi,
    equations,
    chemical_structures,
    images,
    diagram_metadata: diagramMeta,
    correct_answer: input.correct_answer ?? null,
    solution: input.solution ?? null,
    source_reference: input.source_reference ?? null,
    formatting_status: formattingStatus,
    validation_flags: Array.from(new Set(flags)),
  };
}
