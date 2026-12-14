export type NormalizedLanguage = "en" | "hi";

export const DEFAULT_PRACTICE_LANGUAGE: NormalizedLanguage = "hi";
export const PRACTICE_LANGUAGE_STORAGE_KEY = "atomic_practice_language";

/**
 * Normalizes user/API language inputs into the strict `en` | `hi` contract.
 * Returns null for unsupported/invalid values so callers can reject safely
 * instead of silently falling back to English.
 */
export function normalizePracticeLanguage(raw: unknown): NormalizedLanguage | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "en" || v === "english") return "en";
  if (v === "hi" || v === "hindi") return "hi";
  return null;
}

export function isHindiMode(lang: NormalizedLanguage | string | undefined | null): boolean {
  return normalizePracticeLanguage(lang) === "hi";
}

export function readStoredPracticeLanguage(): NormalizedLanguage {
  if (typeof window === "undefined") return DEFAULT_PRACTICE_LANGUAGE;
  try {
    const saved = window.localStorage.getItem(PRACTICE_LANGUAGE_STORAGE_KEY);
    return normalizePracticeLanguage(saved) ?? DEFAULT_PRACTICE_LANGUAGE;
  } catch {
    return DEFAULT_PRACTICE_LANGUAGE;
  }
}

export function writeStoredPracticeLanguage(lang: NormalizedLanguage): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRACTICE_LANGUAGE_STORAGE_KEY, lang);
  } catch {}
}
