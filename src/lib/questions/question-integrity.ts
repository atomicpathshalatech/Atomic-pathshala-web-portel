/**
 * Centralized Question Statement & Translation Integrity Helpers
 *
 * Ensures question statements are never silently dropped, overwritten with
 * empty strings, or missed due to language-casing mismatches across creation,
 * partial updates, test assignment, and student test delivery.
 */

export type NormalizedLanguage = "ENGLISH" | "HINDI" | string;

export interface MinimalTranslation {
  language: string;
  statement: string;
  options?: unknown;
  correctOptionIds?: unknown;
  solution?: string | null;
}

/**
 * Normalizes language codes ("en", "english", "ENGLISH" -> "ENGLISH";
 * "hi", "hindi", "HINDI" -> "HINDI").
 */
export function normalizeTranslationLanguage(lang?: string | null): NormalizedLanguage {
  const upper = String(lang || "ENGLISH").trim().toUpperCase();
  if (upper === "EN" || upper === "ENG" || upper === "ENGLISH") return "ENGLISH";
  if (upper === "HI" || upper === "HIN" || upper === "HINDI") return "HINDI";
  return upper || "ENGLISH";
}

/**
 * Returns true if a statement string contains meaningful non-whitespace content.
 */
export function hasNonEmptyStatement(statement?: string | null): boolean {
  return typeof statement === "string" && statement.trim().length > 0;
}

/**
 * Returns true if at least one translation has a non-empty statement.
 */
export function hasValidQuestionStatement(
  translations?: Array<{ statement?: string | null }> | null
): boolean {
  if (!Array.isArray(translations) || translations.length === 0) return false;
  return translations.some((t) => hasNonEmptyStatement(t?.statement));
}

/**
 * Normalizes and filters translation payloads for creation/persistence.
 * Drops entries with empty/whitespace-only statements and deduplicates by
 * normalized language (keeping the last non-empty entry per language).
 */
export function sanitizeTranslationsForCreate<T extends MinimalTranslation>(
  translations: T | T[] | null | undefined
): T[] {
  const list = Array.isArray(translations)
    ? translations
    : translations && typeof translations === "object"
      ? [translations]
      : [];

  const byLang = new Map<string, T>();
  for (const item of list) {
    if (!item || !hasNonEmptyStatement(item.statement)) continue;
    const normLang = normalizeTranslationLanguage(item.language);
    byLang.set(normLang, {
      ...item,
      language: normLang,
      statement: item.statement.trim(),
    });
  }
  return Array.from(byLang.values());
}

/**
 * Resolves English and Hindi translations from a Question's translation rows,
 * handling legacy lowercase/short language codes ("en", "english", "hi", "hindi")
 * and ensuring `body` falls back to any non-empty translation if English is absent
 * or empty.
 */
export function resolveTestQuestionTranslations<T extends MinimalTranslation>(
  translations: T[] | null | undefined
): {
  enTrans: T | undefined;
  hiTrans: T | undefined;
  primaryTrans: T | undefined;
  body: string;
  bodyHi: string | null;
  enOpts: Record<string, string>;
  hiOpts: Record<string, string>;
} {
  const list = Array.isArray(translations) ? translations : [];

  const enTrans = list.find(
    (t) => normalizeTranslationLanguage(t.language) === "ENGLISH" && hasNonEmptyStatement(t.statement)
  ) ?? list.find((t) => normalizeTranslationLanguage(t.language) === "ENGLISH");

  const hiTrans = list.find(
    (t) => normalizeTranslationLanguage(t.language) === "HINDI" && hasNonEmptyStatement(t.statement)
  ) ?? list.find((t) => normalizeTranslationLanguage(t.language) === "HINDI");

  const firstNonEmpty = list.find((t) => hasNonEmptyStatement(t.statement));
  const primaryTrans =
    (enTrans && hasNonEmptyStatement(enTrans.statement) ? enTrans : undefined) ??
    firstNonEmpty ??
    enTrans ??
    list[0];

  const body =
    (enTrans && hasNonEmptyStatement(enTrans.statement) ? enTrans.statement : undefined) ??
    (firstNonEmpty ? firstNonEmpty.statement : "");

  const bodyHi = hiTrans && hasNonEmptyStatement(hiTrans.statement) ? hiTrans.statement : null;

  const toOpts = (raw: unknown): Record<string, string> => {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return raw as Record<string, string>;
    }
    return {};
  };

  return {
    enTrans,
    hiTrans,
    primaryTrans,
    body,
    bodyHi,
    enOpts: toOpts(enTrans?.options ?? primaryTrans?.options),
    hiOpts: toOpts(hiTrans?.options),
  };
}
