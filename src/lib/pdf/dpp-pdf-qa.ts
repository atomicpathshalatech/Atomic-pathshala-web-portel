import type { FormattedExportTest } from "@/lib/pdf/test-export-engine";
import { getEmbeddedFontAvailability, getEmbeddedKatexCss } from "@/lib/pdf/embedded-fonts";

export interface DppPdfQaResult {
  ok: boolean;
  questionCount: number;
  errors: string[];
  warnings: string[];
}

/**
 * Automated Quality Assurance gate for DPP & Test PDF exports.
 * Checks structural completeness, Question ID uniqueness, option/answer mapping,
 * bilingual parity, and embedded font/KaTeX availability before publishing.
 */
export function validatePdfExportData(
  testData: FormattedExportTest,
  opts: { withSolution: boolean }
): DppPdfQaResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const questions = testData.allQuestions || [];
  if (questions.length === 0) {
    errors.push(`Test ${testData.id} (${testData.name}) has 0 questions.`);
  }

  const seenIds = new Set<string>();
  const isBilingual = testData.languageMode === "BOTH";

  for (const q of questions) {
    if (seenIds.has(q.id)) {
      errors.push(`Duplicate Question ID ${q.id} at Q${q.number}.`);
    }
    seenIds.add(q.id);

    if (!q.statementEn?.trim() && !q.imageUrl && !q.camDrawSvg) {
      errors.push(`Q${q.number} (${q.id}): Missing English question statement.`);
    }

    if (isBilingual && !q.statementHi?.trim() && !q.imageUrl && !q.camDrawSvg) {
      warnings.push(`Q${q.number} (${q.id}): Missing Hindi question statement.`);
    }

    if (!Array.isArray(q.options) || q.options.length < 2) {
      errors.push(`Q${q.number} (${q.id}): Missing options (found ${q.options?.length ?? 0}).`);
    } else {
      const emptyEnOpts = q.options.filter((o) => !o.textEn?.trim());
      if (emptyEnOpts.length === q.options.length) {
        // Image-option questions (match-the-following, figure choices) carry their
        // options inside a figure — an embedded markdown/HTML image in the statement,
        // a diagram imageUrl, or a CamDraw SVG — so the stored option texts are just
        // placeholder labels. Those render fine; only flag genuinely contentless ones.
        const statement = `${q.statementEn || ""} ${q.statementHi || ""}`;
        const hasFigure =
          /!\[[^\]]*\]\([^)]+\)/.test(statement) ||
          /<img[\s>]/i.test(statement) ||
          Boolean(q.imageUrl) ||
          Boolean(q.camDrawSvg);
        if (hasFigure) {
          warnings.push(`Q${q.number} (${q.id}): Option texts are empty; options shown in the question figure.`);
        } else {
          errors.push(`Q${q.number} (${q.id}): All option texts are empty.`);
        }
      }
      if (!q.correctOptionKey || !q.options.some((o) => o.key === q.correctOptionKey)) {
        errors.push(`Q${q.number} (${q.id}): Invalid or unmapped correctOptionKey "${q.correctOptionKey}".`);
      }
    }

    if (opts.withSolution) {
      if (!q.solutionEn?.trim()) {
        warnings.push(`Q${q.number} (${q.id}): Missing English solution.`);
      }
      if (isBilingual && !q.solutionHi?.trim()) {
        warnings.push(`Q${q.number} (${q.id}): Missing Hindi solution.`);
      }
    }
  }

  const fonts = getEmbeddedFontAvailability();
  if (!fonts.timesRegular || !fonts.kokilaRegular) {
    warnings.push(
      `Embedded print fonts incomplete (times=${fonts.timesRegular}, kokila=${fonts.kokilaRegular}).`
    );
  }
  const katexCss = getEmbeddedKatexCss();
  if (!katexCss || !katexCss.includes(".katex-mathml")) {
    errors.push("KaTeX CSS failed to load for PDF math rendering.");
  }

  return {
    ok: errors.length === 0,
    questionCount: questions.length,
    errors,
    warnings,
  };
}
