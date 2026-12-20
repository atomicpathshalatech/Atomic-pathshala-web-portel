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

/** Coerce a stored correctOptionIds JSON value into a sorted, de-duped string[]. */
export function normalizeCorrectOptionIds(raw: unknown): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw === null || raw === undefined || raw === ""
      ? []
      : [raw];
  const cleaned = arr
    .map((v) => String(v ?? "").trim())
    .filter((v) => v.length > 0);
  return Array.from(new Set(cleaned)).sort();
}

export interface BilingualAnswerKeyResult {
  ok: boolean;
  error?: string;
  /** Normalized correct option ids seen per language, for diagnostics. */
  perLanguage: Record<string, string[]>;
}

/**
 * Validates that a question's bilingual answer key is internally consistent
 * (Finding F-06). Two problems are caught BEFORE persistence:
 *
 *   1. A correct option id that does not exist in that language's options.
 *   2. Two languages (e.g. English and Hindi) that each declare a correct
 *      answer, but disagree on WHICH option is correct.
 *
 * The app's convention is that option letters (A/B/C/D) are semantically
 * aligned across translations — only the option *text* differs — so a mismatch
 * in the correct-letter set means the two language versions would mark
 * different answers correct, which is a data-integrity defect. This function
 * only compares languages that actually declare a non-empty key, so
 * statement-only or not-yet-translated rows never trip it. It is pure (no I/O)
 * and does not mutate its input.
 */
export function validateBilingualAnswerKey(
  translations: Array<{
    language?: string | null;
    options?: unknown;
    correctOptionIds?: unknown;
  }> | null | undefined
): BilingualAnswerKeyResult {
  const list = Array.isArray(translations) ? translations : [];
  const perLanguage: Record<string, string[]> = {};
  const declaring: Array<{ lang: string; keys: string[] }> = [];

  for (const t of list) {
    const lang = normalizeTranslationLanguage(t?.language);
    const keys = normalizeCorrectOptionIds(t?.correctOptionIds);
    perLanguage[lang] = keys;
    if (keys.length === 0) continue;

    // 1. Every correct id must exist among this language's options (when options are present).
    if (t?.options && typeof t.options === "object" && !Array.isArray(t.options)) {
      const optionKeys = new Set(Object.keys(t.options as Record<string, unknown>));
      if (optionKeys.size > 0) {
        const missing = keys.filter((k) => !optionKeys.has(k));
        if (missing.length > 0) {
          return {
            ok: false,
            error: `${lang} answer key references option(s) [${missing.join(", ")}] that are not present in its options.`,
            perLanguage,
          };
        }
      }
    }

    declaring.push({ lang, keys });
  }

  // 2. Cross-language agreement among the languages that declare a key.
  for (let i = 1; i < declaring.length; i++) {
    const a = declaring[0]!;
    const b = declaring[i]!;
    if (a.keys.join("|") !== b.keys.join("|")) {
      return {
        ok: false,
        error:
          `Bilingual answer key mismatch: ${a.lang} marks [${a.keys.join(", ")}] correct but ` +
          `${b.lang} marks [${b.keys.join(", ")}]. Both languages must mark the same option(s) correct.`,
        perLanguage,
      };
    }
  }

  return { ok: true, perLanguage };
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
