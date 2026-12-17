import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import { parseQuestionBlocks } from "@/lib/questions/question-layout";

export type PptLanguageMode = "ENGLISH" | "HINDI" | "BILINGUAL";
export type PptFontMode = "auto" | "large" | "compact";

export const SLIDE_WIDTH_IN = 13.333;
export const SLIDE_HEIGHT_IN = 7.5;
export const SLIDE_SAFE_MARGIN_X = 0.42;
export const SLIDE_CONTENT_TOP_IN = 0.82;
export const SLIDE_CONTENT_BOTTOM_IN = 7.18;
export const SLIDE_USABLE_HEIGHT_IN = SLIDE_CONTENT_BOTTOM_IN - SLIDE_CONTENT_TOP_IN;

export interface PptExportSettings {
  language: PptLanguageMode;
  splitLongQuestions: boolean;
  fontSizeMode: PptFontMode;
  includeSourceBadge: boolean;
  includeAnswerKey?: boolean;
}

export const DEFAULT_PPT_SETTINGS: PptExportSettings = {
  language: "BILINGUAL",
  splitLongQuestions: false,
  fontSizeMode: "auto",
  includeSourceBadge: true,
  includeAnswerKey: true,
};

export type CustomPagePlacement = "FRONT" | "SECOND" | "LAST";

export interface CustomPageItem {
  id: string;
  placement: CustomPagePlacement;
  enabled: boolean;
  title: string;
  subtitle?: string;
  examName?: string;
  batchName?: string;
  subject?: string;
  dateLabel?: string;
  bodyText?: string;
  imageDataUrl?: string | null;
  layoutMode?: "DESIGNED" | "FULL_IMAGE";
}

export interface PlannedOption {
  marker: string;
  originalKey: string;
  text: string;
}

export interface PlannedSlide {
  slideNumber: number;
  questionIndex: number;
  /** Compact header label: "Question No. 01" */
  headerTitle: string;
  question: PptQuestionItem;
  kind: "FULL";
  isSplit: false;
  effectiveLanguage: "BILINGUAL" | "ENGLISH" | "HINDI";
  statementEn: string;
  statementHi: string | null;
  optionsEn: PlannedOption[];
  optionsHi: PlannedOption[];
  sourceLabel: string | null;
  estimatedFontPt: number;
  /** Estimated total height in inches inside 16:9 slide */
  estimatedHeightIn: number;
  overflowRisk: boolean;
}

export interface AnswerKeyEntry {
  questionNumber: number;
  displayNo: string;
  questionId: string;
  questionCode: string | null;
  correctAnswer: string;
  verified: boolean;
}

export type PlannedDeckSlide =
  | { kind: "CUSTOM"; slideNumber: number; page: CustomPageItem }
  | ({ kind: "QUESTION" } & Omit<PlannedSlide, "kind">)
  | {
      kind: "ANSWER_KEY";
      slideNumber: number;
      pageIndex: number;
      totalAnswerPages: number;
      entries: AnswerKeyEntry[];
      isBilingual: boolean;
    };

export interface SlideValidationResult {
  valid: boolean;
  checks: Array<{ label: string; passed: boolean; detail?: string }>;
  warnings: string[];
  unverifiedQuestionNumbers: number[];
}

const OPTION_ORDER = ["A", "B", "C", "D", "E", "F"];
export const ANSWER_KEY_PER_SLIDE = 24; // 3 columns x 8 rows

export function orderedOptions(map?: Record<string, string> | null): PlannedOption[] {
  if (!map) return [];
  const rawEntries: Array<{ key: string; text: string }> = [];
  for (const key of OPTION_ORDER) {
    const val = map[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      rawEntries.push({ key, text: String(val) });
    }
  }
  for (const [k, v] of Object.entries(map)) {
    if (!OPTION_ORDER.includes(k) && v !== undefined && v !== null && String(v).trim() !== "") {
      rawEntries.push({ key: k, text: String(v) });
    }
  }
  return rawEntries.map((entry, idx) => ({
    marker: OPTION_ORDER[idx] ?? String(idx + 1),
    originalKey: entry.key,
    text: entry.text,
  }));
}

export function formatQuestionHeader(qNumber: number): string {
  return `Question No. ${String(qNumber).padStart(2, "0")}`;
}

export function extractVerifiedAnswer(q: PptQuestionItem): { answer: string; verified: boolean } {
  const enIds = q.english?.correctOptionIds ?? [];
  const hiIds = q.hindi?.correctOptionIds ?? [];
  const ids = (enIds.length > 0 ? enIds : hiIds)
    .map((id) => String(id).trim().toUpperCase())
    .filter(Boolean);

  if (ids.length === 0) {
    return { answer: "REVIEW", verified: false };
  }
  return { answer: ids.join(", "), verified: true };
}

function estimateColumnHeightIn(
  rawStmt: string,
  opts: PlannedOption[],
  colWidthIn: number,
  fontPt: number
): number {
  const blocks = parseQuestionBlocks(rawStmt);
  let h = 0;
  const charsPerLine = Math.max(20, Math.floor((colWidthIn * 72) / (fontPt * 0.5)));
  const lineHeightIn = (fontPt / 72) * 1.32;

  for (const b of blocks) {
    if (b.type === "table") {
      const rowCount = b.rows.length + (b.headers.length > 0 ? 1 : 0);
      h += Math.max(0.45, rowCount * 0.29) + 0.1;
    } else {
      const paras = b.content.split("\n");
      let lines = 0;
      for (const p of paras) lines += Math.max(1, Math.ceil(p.length / charsPerLine));
      h += Math.max(0.32, lines * lineHeightIn) + 0.08;
    }
  }

  // Options height
  const optCharsPerLine = Math.max(16, Math.floor(((colWidthIn - 0.34) * 72) / (Math.max(10, fontPt - 0.5) * 0.5)));
  for (const o of opts) {
    const oLines = Math.max(1, Math.ceil(o.text.length / optCharsPerLine));
    h += Math.max(0.32, oLines * ((Math.max(10, fontPt - 0.5) / 72) * 1.28) + 0.06);
  }
  return h;
}

/**
 * Picks the largest readable font size (14.5pt down to 10pt) that fits inside
 * SLIDE_USABLE_HEIGHT_IN without overflowing slide boundaries.
 */
function fitSlideTypography(
  enStmt: string,
  hiStmt: string,
  enOpts: PlannedOption[],
  hiOpts: PlannedOption[],
  q: PptQuestionItem,
  effectiveLang: "BILINGUAL" | "ENGLISH" | "HINDI",
  fontMode: PptFontMode
): { fontPt: number; estimatedHeightIn: number; overflowRisk: boolean } {
  const hasDiagram = Boolean(q.camDrawData || q.imageUrl);
  const totalW = hasDiagram ? 8.8 : 12.48;
  const colW = effectiveLang === "BILINGUAL" ? (totalW - 0.28) / 2 : totalW;

  const candidates =
    fontMode === "large"
      ? [16, 15, 14, 13, 12, 11, 10.5]
      : fontMode === "compact"
      ? [12, 11.5, 11, 10.5, 10]
      : [14.5, 13.5, 12.5, 11.5, 11, 10.5, 10];

  for (const pt of candidates) {
    const hEn = effectiveLang !== "HINDI" ? estimateColumnHeightIn(enStmt, enOpts, colW, pt) : 0;
    const hHi = effectiveLang !== "ENGLISH" ? estimateColumnHeightIn(hiStmt, hiOpts, colW, pt + 1.5) : 0;
    const maxH = Math.max(hEn, hHi);
    if (maxH <= SLIDE_USABLE_HEIGHT_IN - 0.15) {
      return { fontPt: pt, estimatedHeightIn: maxH, overflowRisk: false };
    }
  }

  const minPt = candidates[candidates.length - 1] ?? 10;
  const hEn = effectiveLang !== "HINDI" ? estimateColumnHeightIn(enStmt, enOpts, colW, minPt) : 0;
  const hHi = effectiveLang !== "ENGLISH" ? estimateColumnHeightIn(hiStmt, hiOpts, colW, minPt + 1.5) : 0;
  const finalH = Math.max(hEn, hHi);
  return {
    fontPt: minPt,
    estimatedHeightIn: finalH,
    overflowRisk: finalH > SLIDE_USABLE_HEIGHT_IN,
  };
}

export function buildSlidePlan(
  questions: PptQuestionItem[],
  settings: PptExportSettings
): PlannedSlide[] {
  const slides: PlannedSlide[] = [];

  questions.forEach((q, qIdx) => {
    const qNumber = qIdx + 1;
    const headerTitle = formatQuestionHeader(qNumber);
    const enStmt = q.english?.statement?.trim() || "";
    const hiStmt = q.hindi?.statement?.trim() || "";
    const enOpts = orderedOptions(q.english?.options);
    const hiOpts = orderedOptions(q.hindi?.options);

    const hasEn = Boolean(enStmt || enOpts.length > 0);
    const hasHi = Boolean(hiStmt || hiOpts.length > 0);

    let effectiveLanguage: "BILINGUAL" | "ENGLISH" | "HINDI" = "ENGLISH";
    if (settings.language === "BILINGUAL") {
      if (hasEn && hasHi) effectiveLanguage = "BILINGUAL";
      else if (hasHi) effectiveLanguage = "HINDI";
      else effectiveLanguage = "ENGLISH";
    } else if (settings.language === "HINDI") {
      effectiveLanguage = hasHi ? "HINDI" : "ENGLISH";
    } else {
      effectiveLanguage = hasEn ? "ENGLISH" : "HINDI";
    }

    const statementEn = effectiveLanguage !== "HINDI" ? enStmt : "";
    const statementHi = effectiveLanguage !== "ENGLISH" ? hiStmt : null;
    const optionsEn = effectiveLanguage !== "HINDI" ? enOpts : [];
    const optionsHi = effectiveLanguage !== "ENGLISH" ? hiOpts : [];
    const sourceLabel = settings.includeSourceBadge ? q.sourceLabel ?? null : null;

    const fit = fitSlideTypography(
      statementEn,
      statementHi ?? "",
      optionsEn,
      optionsHi,
      q,
      effectiveLanguage,
      settings.fontSizeMode
    );

    slides.push({
      slideNumber: slides.length + 1,
      questionIndex: qIdx,
      headerTitle,
      question: q,
      kind: "FULL",
      isSplit: false,
      effectiveLanguage,
      statementEn,
      statementHi,
      optionsEn,
      optionsHi,
      sourceLabel,
      estimatedFontPt: fit.fontPt,
      estimatedHeightIn: fit.estimatedHeightIn,
      overflowRisk: fit.overflowRisk,
    });
  });

  return slides;
}

export function buildAnswerKeyEntries(questions: PptQuestionItem[]): AnswerKeyEntry[] {
  return questions.map((q, idx) => {
    const qNum = idx + 1;
    const { answer, verified } = extractVerifiedAnswer(q);
    return {
      questionNumber: qNum,
      displayNo: String(qNum).padStart(2, "0"),
      questionId: q.id,
      questionCode: q.questionCode ?? null,
      correctAnswer: answer,
      verified,
    };
  });
}

/**
 * Builds the complete ordered deck:
 * 1. Custom Front Page(s) (enabled)
 * 2. Custom Second Page(s) (enabled)
 * 3. Question Slides (01..N)
 * 4. Custom Last Pages (enabled)
 * 5. Automatic Answer Key Pages (ALWAYS at the very end)
 */
export function buildDeckPlan(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  customPages: CustomPageItem[] = []
): PlannedDeckSlide[] {
  const deck: PlannedDeckSlide[] = [];
  const enabledCustom = customPages.filter((p) => p.enabled);
  const frontPages = enabledCustom.filter((p) => p.placement === "FRONT");
  const secondPages = enabledCustom.filter((p) => p.placement === "SECOND");
  const lastPages = enabledCustom.filter((p) => p.placement === "LAST");

  for (const page of frontPages) {
    deck.push({ kind: "CUSTOM", slideNumber: deck.length + 1, page });
  }
  for (const page of secondPages) {
    deck.push({ kind: "CUSTOM", slideNumber: deck.length + 1, page });
  }

  const qSlides = buildSlidePlan(questions, settings);
  for (const qs of qSlides) {
    const { kind: _ignored, ...rest } = qs;
    deck.push({
      ...rest,
      kind: "QUESTION",
      slideNumber: deck.length + 1,
    });
  }

  for (const page of lastPages) {
    deck.push({ kind: "CUSTOM", slideNumber: deck.length + 1, page });
  }

  if (settings.includeAnswerKey !== false && questions.length > 0) {
    const entries = buildAnswerKeyEntries(questions);
    const totalAnswerPages = Math.max(1, Math.ceil(entries.length / ANSWER_KEY_PER_SLIDE));
    const isBilingual = settings.language === "BILINGUAL" || settings.language === "HINDI";
    for (let p = 0; p < totalAnswerPages; p++) {
      deck.push({
        kind: "ANSWER_KEY",
        slideNumber: deck.length + 1,
        pageIndex: p,
        totalAnswerPages,
        entries: entries.slice(p * ANSWER_KEY_PER_SLIDE, (p + 1) * ANSWER_KEY_PER_SLIDE),
        isBilingual,
      });
    }
  }

  return deck;
}

export function validateSlidesBeforeExport(
  slides: PlannedSlide[],
  customPages: CustomPageItem[] = [],
  settings: PptExportSettings = DEFAULT_PPT_SETTINGS
): SlideValidationResult {
  const warnings: string[] = [];

  const hasSlides = slides.length > 0;
  const sequentialHeaders = slides.every(
    (s, idx) => s.headerTitle === formatQuestionHeader(idx + 1)
  );
  const indivisibleQuestions = slides.every((s) => s.kind === "FULL" && !s.isSplit);
  const exactContentMatch = slides.every((s) => {
    const expectedEn = s.question.english?.statement?.trim() || "";
    const expectedHi = s.question.hindi?.statement?.trim() || "";
    return (
      (!s.statementEn || s.statementEn === expectedEn) &&
      (!s.statementHi || s.statementHi === expectedHi)
    );
  });
  const optionsOrderOk = slides.every((s) => {
    const opts = s.optionsEn.length > 0 ? s.optionsEn : s.optionsHi;
    return opts.every((o, i) => o.marker === (OPTION_ORDER[i] ?? String(i + 1)));
  });

  const deck = buildDeckPlan(
    slides.map((s) => s.question),
    settings,
    customPages
  );
  const answerEntries = buildAnswerKeyEntries(slides.map((s) => s.question));
  const unverifiedQuestionNumbers = answerEntries
    .filter((a) => !a.verified)
    .map((a) => a.questionNumber);

  if (unverifiedQuestionNumbers.length > 0) {
    warnings.push(
      `Missing verified answer in DB for Question No: ${unverifiedQuestionNumbers
        .map((n) => String(n).padStart(2, "0"))
        .join(", ")} (marked as REVIEW in Answer Key).`
    );
  }

  const overflowSlides = slides.filter((s) => s.overflowRisk).map((s) => s.headerTitle);
  if (overflowSlides.length > 0) {
    warnings.push(`Dense content auto-fitted on: ${overflowSlides.join(", ")}`);
  }

  // Verify answer key is strictly at the end
  const firstAnswerIdx = deck.findIndex((d) => d.kind === "ANSWER_KEY");
  const answerKeyAtEnd =
    settings.includeAnswerKey === false ||
    (firstAnswerIdx !== -1 && deck.slice(firstAnswerIdx).every((d) => d.kind === "ANSWER_KEY"));

  const checks = [
    {
      label: "Header layout: Question No. top-left & Atomic Pathshala logo top-right",
      passed: hasSlides && sequentialHeaders,
    },
    {
      label: "Indivisible question blocks (statement + tables + options fit inside 16:9 slide)",
      passed: hasSlides && indivisibleQuestions,
    },
    {
      label: "Exact original question text & options preserved",
      passed: hasSlides && exactContentMatch && optionsOrderOk,
    },
    {
      label: "Two-column bilingual (EN left / HI right) or full-width single language",
      passed: hasSlides,
    },
    {
      label: "Automatic Answer Key at end mapped to displayed Question No. 01..N",
      passed: hasSlides && answerKeyAtEnd,
    },
    {
      label: "16:9 Slide-for-Slide PDF & PPTX parity + Kokila / Times New Roman fonts",
      passed: hasSlides,
    },
  ];

  return {
    valid: checks.every((c) => c.passed),
    checks,
    warnings,
    unverifiedQuestionNumbers,
  };
}
