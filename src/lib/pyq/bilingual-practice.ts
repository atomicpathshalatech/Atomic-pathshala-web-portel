import { normalizeOptions } from "@/lib/qc/question";

export type PyqLangKey = "ENGLISH" | "HINDI";

export type PyqPracticeTranslation = {
  statement: string;
  options: { key: string; text: string }[];
};

export type RawTranslationRow = {
  language: string;
  statement?: string | null;
  options?: unknown;
  solution?: string | null;
};

/**
 * Finds the best matching translation row for the target language.
 * Matches explicit language codes first, and only falls back to Devanagari
 * script detection for Hindi when no explicit English tag is present.
 */
export function findTranslationByLang<T extends RawTranslationRow>(
  translations: T[],
  target: PyqLangKey
): T | undefined {
  if (target === "ENGLISH") {
    return translations.find((x) => {
      const l = x.language?.trim().toUpperCase();
      return (l === "ENGLISH" || l === "EN") && Boolean(x.statement?.trim());
    });
  }
  const explicitHindi = translations.find((x) => {
    const l = x.language?.trim().toUpperCase();
    return (l === "HINDI" || l === "HI") && Boolean(x.statement?.trim());
  });
  if (explicitHindi) return explicitHindi;

  return translations.find((x) => {
    const l = x.language?.trim().toUpperCase();
    return (
      l !== "ENGLISH" &&
      l !== "EN" &&
      /[\u0900-\u097F]/.test(x.statement || "") &&
      Boolean(x.statement?.trim())
    );
  });
}

/**
 * Orders target options to match the reference option key sequence so option
 * ordering remains identical across English and Hindi views.
 */
export function alignOptionsOrder(
  options: { key: string; text: string }[],
  reference: { key: string; text: string }[]
): { key: string; text: string }[] {
  if (options.length === 0 || reference.length === 0) return options;
  const orderMap = new Map(reference.map((o, idx) => [o.key.toUpperCase(), idx]));
  return [...options].sort((a, b) => {
    const ia = orderMap.get(a.key.toUpperCase());
    const ib = orderMap.get(b.key.toUpperCase());
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return 0;
  });
}

/**
 * Builds the normalized bilingual translation map for a verified PYQ question.
 * Returns null when no non-empty statement exists in any translation.
 */
export function buildBilingualQuestionContent(rawTranslations: RawTranslationRow[]): {
  primaryStatement: string;
  primaryOptions: { key: string; text: string }[];
  translations: Partial<Record<PyqLangKey, PyqPracticeTranslation>>;
} | null {
  const en = findTranslationByLang(rawTranslations, "ENGLISH");
  const hi = findTranslationByLang(rawTranslations, "HINDI");
  const fallback = rawTranslations.find((x) => Boolean(x.statement?.trim()));
  const primary = en ?? hi ?? fallback;
  if (!primary?.statement?.trim()) return null;

  const primaryOptions = normalizeOptions(primary.options);
  const enOptions = en ? alignOptionsOrder(normalizeOptions(en.options), primaryOptions) : [];
  const hiOptionsRaw = hi ? alignOptionsOrder(normalizeOptions(hi.options), enOptions.length ? enOptions : primaryOptions) : [];

  const translations: Partial<Record<PyqLangKey, PyqPracticeTranslation>> = {};
  if (en?.statement?.trim()) {
    translations.ENGLISH = {
      statement: en.statement,
      options: enOptions.length > 0 ? enOptions : primaryOptions,
    };
  }
  if (hi?.statement?.trim()) {
    translations.HINDI = {
      statement: hi.statement,
      options: hiOptionsRaw.length > 0 ? hiOptionsRaw : enOptions.length > 0 ? enOptions : primaryOptions,
    };
  }
  if (!translations.ENGLISH && !translations.HINDI && fallback?.statement?.trim()) {
    const key: PyqLangKey = /[\u0900-\u097F]/.test(fallback.statement) ? "HINDI" : "ENGLISH";
    translations[key] = {
      statement: fallback.statement,
      options: primaryOptions,
    };
  }

  return {
    primaryStatement: primary.statement,
    primaryOptions,
    translations,
  };
}
