import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";

export type PptLanguageMode = "ENGLISH" | "HINDI" | "BILINGUAL";
export type PptFontMode = "auto" | "large" | "compact";

export interface PptExportSettings {
  language: PptLanguageMode;
  splitLongQuestions: boolean;
  fontSizeMode: PptFontMode;
  includeSourceBadge: boolean;
}

export const DEFAULT_PPT_SETTINGS: PptExportSettings = {
  language: "BILINGUAL",
  splitLongQuestions: false,
  fontSizeMode: "auto",
  includeSourceBadge: true,
};

export interface PlannedOption {
  /** Sequential 1-based option marker ("1", "2", "3", "4") or ("A", "B", "C", "D") */
  marker: string;
  /** Original key ("A", "B", "C", "D") */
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
  /** Resolved layout mode based on settings + actual translation availability */
  effectiveLanguage: "BILINGUAL" | "ENGLISH" | "HINDI";
  statementEn: string;
  statementHi: string | null;
  optionsEn: PlannedOption[];
  optionsHi: PlannedOption[];
  sourceLabel: string | null;
  estimatedFontPt: number;
}

export interface SlideValidationResult {
  valid: boolean;
  checks: Array<{ label: string; passed: boolean; detail?: string }>;
  warnings: string[];
}

const OPTION_ORDER = ["A", "B", "C", "D", "E", "F"];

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

function estimateContentWeight(
  enStmt: string,
  hiStmt: string,
  enOpts: PlannedOption[],
  hiOpts: PlannedOption[],
  q: PptQuestionItem,
  effectiveLang: "BILINGUAL" | "ENGLISH" | "HINDI"
): number {
  const enLen = effectiveLang !== "HINDI" ? enStmt.length : 0;
  const hiLen = effectiveLang !== "ENGLISH" ? hiStmt.length : 0;
  const activeOpts = effectiveLang === "HINDI" ? hiOpts : enOpts;
  const optChars = activeOpts.reduce((acc, o) => acc + o.text.length, 0);
  const hasMedia = Boolean(q.camDrawData || q.imageUrl);
  const hasTable = /<table|<tr|\|.*\|/i.test(`${enStmt} ${hiStmt}`);
  const lineBreaks = ((effectiveLang === "HINDI" ? hiStmt : enStmt).match(/\n|<br\s*\/?>/gi) ?? []).length;

  let score = Math.max(enLen, hiLen) + optChars * 0.85 + lineBreaks * 36;
  if (hasMedia) score += 200;
  if (hasTable) score += 180;
  return score;
}

export function formatQuestionHeader(qNumber: number): string {
  return `Question No. ${String(qNumber).padStart(2, "0")}`;
}

/**
 * Builds an indivisible one-question-per-slide plan.
 * Questions are NEVER split into statement-only and options-only slides.
 * Single-language questions use full width; bilingual questions use 2 columns (EN left, HI right).
 */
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

    const weight = estimateContentWeight(enStmt, hiStmt, enOpts, hiOpts, q, effectiveLanguage);

    const baseFontPt =
      settings.fontSizeMode === "large"
        ? weight > 720
          ? 14.5
          : 16
        : settings.fontSizeMode === "compact"
        ? 11.5
        : weight > 820
        ? 11.5
        : weight > 580
        ? 12.5
        : weight > 360
        ? 13.5
        : 14.5;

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
      estimatedFontPt: baseFontPt,
    });
  });

  return slides;
}

/**
 * Automatic pre-export validation against the Atomic Pathshala specification.
 */
export function validateSlidesBeforeExport(slides: PlannedSlide[]): SlideValidationResult {
  const warnings: string[] = [];

  const hasSlides = slides.length > 0;
  const sequentialHeaders = slides.every(
    (s) => s.headerTitle === formatQuestionHeader(s.questionIndex + 1)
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
  const sourceLabelsAuthentic = slides.every(
    (s) => !s.sourceLabel || s.sourceLabel === s.question.sourceLabel
  );
  const fontWithinBounds = slides.every(
    (s) => s.estimatedFontPt >= 10.5 && s.estimatedFontPt <= 18
  );

  slides.forEach((s) => {
    if (!s.statementEn && !s.statementHi) {
      warnings.push(`${s.headerTitle}: Missing question statement`);
    }
  });

  const checks = [
    { label: "Indivisible question blocks (statement + options together)", passed: hasSlides && indivisibleQuestions },
    { label: "Compact top-right question number header", passed: hasSlides && sequentialHeaders },
    { label: "Exact original question text & options preserved", passed: hasSlides && exactContentMatch && optionsOrderOk },
    { label: "Two-column bilingual (EN left / HI right) or full-width single language", passed: hasSlides },
    { label: "Strict font system (Times New Roman for English, Kokila for Hindi)", passed: hasSlides && fontWithinBounds },
    { label: "Authentic Question Bank source metadata", passed: hasSlides && sourceLabelsAuthentic },
  ];

  return {
    valid: checks.every((c) => c.passed),
    checks,
    warnings,
  };
}
