/**
 * Answer ↔ Solution Consistency Engine (Module 5 — single source of truth)
 *
 * The recurring production bug is: the correct option stored for a question
 * disagrees with the option the written solution actually concludes
 * ("displayed answer A, solution proves B"). The correct answer and the
 * solution are produced as independent fields by the model (and can be edited
 * independently by a teacher), so nothing structurally guarantees they agree.
 *
 * This module is the ONE canonical check for that invariant. It is pure (no
 * I/O), works in letter-space (A/B/C/D…) for the authored `Question` bank and
 * offers an index-space adapter for the `ai_chat` quiz bank, and is
 * CONFIDENCE-GATED: it only reports a mismatch when it can confidently read
 * which option the solution concludes. A prose solution that never names an
 * option is reported as `confident: false` and must NEVER be treated as a
 * mismatch — that would turn good questions bad.
 *
 * Callers decide what to do with a confident mismatch:
 *   - generation persist  → mark NEEDS_REVIEW (never auto-publish)
 *   - manual create/edit  → flag the write NEEDS_REVIEW with a clear reason
 *   - student evaluation  → FLAG only; the stored (admin-verified) answer is
 *     the single source of truth and is NEVER overridden by the solution.
 */

export type ConclusionConfidence = "explicit" | "parenthetical" | "quoted" | "none";

export interface ConcludedOption {
  /** Canonical option letters the solution concludes, e.g. ["B"] or ["B","D"]. Empty when unknown. */
  keys: string[];
  confidence: ConclusionConfidence;
}

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;

/** Map a single captured token ("B", "b", "3") to a canonical option letter. */
function tokenToLetter(token: string): string | null {
  const t = token.trim();
  if (!t) return null;
  if (/^[0-9]$/.test(t)) {
    const idx = Number(t) - 1; // printable quizzes number options 1-based
    return idx >= 0 && idx < LETTERS.length ? LETTERS[idx]! : null;
  }
  const up = t.toUpperCase();
  return (LETTERS as readonly string[]).includes(up) ? up : null;
}

/** Normalise any stored correct-key value into sorted, de-duped canonical letters. */
export function normalizeKeys(raw: unknown): string[] {
  const arr = Array.isArray(raw) ? raw : raw === null || raw === undefined || raw === "" ? [] : [raw];
  const letters = arr
    .map((v) => tokenToLetter(String(v ?? "")))
    .filter((v): v is string => Boolean(v));
  return Array.from(new Set(letters)).sort();
}

function optionsToMap(options: unknown): Record<string, string> {
  if (Array.isArray(options)) {
    const map: Record<string, string> = {};
    options.forEach((o, i) => {
      const letter = LETTERS[i];
      if (letter) map[letter] = String(o ?? "");
    });
    return map;
  }
  if (options && typeof options === "object") {
    const src = options as Record<string, unknown>;
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(src)) {
      const letter = tokenToLetter(k);
      if (letter) map[letter] = String(v ?? "");
    }
    return map;
  }
  return {};
}

// A letter/number explicitly introduced by an answer marker — the strongest signal.
// Handles: "Final Answer: Option (B)", "answer is B", "correct option - 3",
// Hindi "अंतिम उत्तर : विकल्प (B)", "उत्तर (2)".
const EXPLICIT = new RegExp(
  "(?:final\\s*answer|correct\\s*(?:answer|option)|answer|option|ans|अंतिम\\s*उत्तर|सही\\s*(?:उत्तर|विकल्प)|उत्तर|विकल्प)" +
    "\\s*(?:is|:|-|=|है)?\\s*" +
    "\\(?\\s*([A-Ha-h1-9])\\s*\\)?(?![A-Za-z0-9])",
  "gi"
);

// A bare parenthesised token near the end, e.g. "...hence (B)."
const PARENTHETICAL = /\(\s*([A-Ha-h1-9])\s*\)(?![A-Za-z0-9])/g;

/**
 * Reads which option(s) a written solution concludes. Scans every match and
 * keeps the LAST one (solutions conclude at the end). Explicit answer markers
 * win over bare parentheticals; a single quoted option text is the weakest
 * fallback and only used when `options` are supplied.
 */
export function deriveConcludedOption(
  solution: string | null | undefined,
  options?: unknown
): ConcludedOption {
  const raw = readConcluded(solution, options);
  if (raw.keys.length === 0) return raw;

  // Clamp to options that ACTUALLY exist. A stray standalone "(E)" in a
  // 4-option question is not a real conclusion — dropping it stops a
  // non-existent option being reported as the answer. Only clamps when the
  // option set is known; if everything is dropped, the reading is "none".
  const validLetters = Object.keys(optionsToMap(options));
  if (validLetters.length === 0) return raw;
  const kept = raw.keys.filter((k) => validLetters.includes(k));
  if (kept.length === raw.keys.length) return raw;
  return { keys: kept, confidence: kept.length ? raw.confidence : "none" };
}

function readConcluded(
  solution: string | null | undefined,
  options?: unknown
): ConcludedOption {
  const text = typeof solution === "string" ? solution.trim() : "";
  if (!text) return { keys: [], confidence: "none" };

  // 1. Explicit marker(s). Collect all, keep the last; if several distinct
  //    letters are explicitly named together at the tail ("B and D"), treat as a set.
  //    Prefer alphabetic option letters over a bare number: "the value is 3, so
  //    the answer is B" should read as B, not C — a loose number is the weaker
  //    signal and is only used when NO option letter was explicitly marked.
  const alphaLetters: string[] = [];
  const numberLetters: string[] = [];
  for (const m of text.matchAll(EXPLICIT)) {
    const raw = m[1]!;
    const letter = tokenToLetter(raw);
    if (!letter) continue;
    if (/^[A-Ha-h]$/.test(raw)) alphaLetters.push(letter);
    else numberLetters.push(letter);
  }
  const explicitLetters = alphaLetters.length > 0 ? alphaLetters : numberLetters;
  if (explicitLetters.length > 0) {
    // "B and D" style: if the last explicit marker is immediately followed by
    // "and/," + another parenthesised/plain letter, capture the pair.
    // Each letter must be a STANDALONE token (bounded by non-alphanumerics), so
    // "the answer is B and energy is conserved" does NOT read as options [B, E] —
    // the lookarounds stop a word-initial letter ("e" of "energy") being captured.
    const tail = text.slice(-80);
    const multi = Array.from(
      tail.matchAll(
        /(?<![A-Za-z0-9])([A-Ha-h1-9])(?![A-Za-z0-9])\s*\)?\s*(?:and|,|एवं|और|&)\s*\(?\s*([A-Ha-h1-9])(?![A-Za-z0-9])/gi
      )
    );
    if (multi.length > 0) {
      const last = multi[multi.length - 1]!;
      const pair = normalizeKeys([tokenToLetter(last[1]!), tokenToLetter(last[2]!)]);
      if (pair.length >= 2) return { keys: pair, confidence: "explicit" };
    }
    return { keys: [explicitLetters[explicitLetters.length - 1]!], confidence: "explicit" };
  }

  // 2. Bare parenthetical, last one wins.
  const parens: string[] = [];
  for (const m of text.matchAll(PARENTHETICAL)) {
    const letter = tokenToLetter(m[1]!);
    if (letter) parens.push(letter);
  }
  if (parens.length > 0) {
    return { keys: [parens[parens.length - 1]!], confidence: "parenthetical" };
  }

  // 3. Quoted option text fallback — only when exactly one option's text appears.
  const map = optionsToMap(options);
  const entries = Object.entries(map).filter(([, v]) => v && v.trim().length >= 3);
  if (entries.length > 0) {
    const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
    const nt = norm(text);
    const hits = entries.filter(([, v]) => nt.includes(norm(v)));
    if (hits.length === 1) return { keys: [hits[0]![0]], confidence: "quoted" };
  }

  return { keys: [], confidence: "none" };
}

export interface ConsistencyResult {
  ok: boolean;
  /** True only when the solution's conclusion could be read at all. */
  confident: boolean;
  concluded: string[];
  stored: string[];
  confidence: ConclusionConfidence;
  reason?: string;
}

export interface ReconciledAnswer {
  /** Empty when the answer could not be verified — the caller shows "Answer not verified". */
  correctAnswer: string[];
  /** True only when the AI's answer and its own written solution agree. */
  answerVerified: boolean;
  /** True when the AI's answer and its solution name different options. */
  answerMismatch: boolean;
  /** The option(s) the AI stated, before reconciliation. */
  aiSuggestedAnswer: string[];
  /** The option(s) the written solution concludes, before reconciliation. */
  solutionAnswer: string[];
}

/**
 * True when a question's English and Hindi correct-answer keys are BOTH set and
 * name different options (Problem 3). Scoring reads English first, so such a
 * question must not enter a test. Returns false when either side is empty
 * (nothing to contradict).
 */
export function bilingualKeysConflict(enRaw: unknown, hiRaw: unknown): boolean {
  const en = normalizeKeys(enRaw);
  const hi = normalizeKeys(hiRaw);
  if (!en.length || !hi.length) return false;
  return en.length !== hi.length || !en.every((k) => hi.includes(k));
}

/**
 * Reconciles the AI's stated correct option with the option its own written
 * solution actually concludes (Problem 2). It NEVER defaults to "A": an answer
 * that cannot be verified is returned empty so the teacher must confirm one
 * before the question is used.
 *  - agree               -> fill, answerVerified = true
 *  - AI letter only      -> fill the AI's letter, not independently verified
 *  - solution names one  -> fill only when the solution explicitly/parenthetically names it
 *  - differ / nothing    -> leave empty; answerMismatch set when they differ; both surfaced to the teacher
 */
export function reconcileExtractedAnswer(
  rawAiAnswer: unknown,
  solution: string | null | undefined,
  options: unknown
): ReconciledAnswer {
  const aiKeys = normalizeKeys(rawAiAnswer);
  const { keys: solKeys, confidence } = deriveConcludedOption(solution, options);
  const strong = confidence === "explicit" || confidence === "parenthetical";
  const base = { aiSuggestedAnswer: aiKeys, solutionAnswer: solKeys };
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));

  if (aiKeys.length && solKeys.length) {
    if (same(aiKeys, solKeys)) {
      return { ...base, correctAnswer: aiKeys, answerVerified: true, answerMismatch: false };
    }
    // They disagree — never guess; leave empty and surface both to the teacher.
    return { ...base, correctAnswer: [], answerVerified: false, answerMismatch: true };
  }
  if (aiKeys.length && !solKeys.length) {
    return { ...base, correctAnswer: aiKeys, answerVerified: false, answerMismatch: false };
  }
  if (!aiKeys.length && solKeys.length && strong) {
    return { ...base, correctAnswer: solKeys, answerVerified: false, answerMismatch: false };
  }
  return { ...base, correctAnswer: [], answerVerified: false, answerMismatch: false };
}

const NON_OPTION_TYPES = new Set(["INTEGER", "NUMERIC", "NUMERICAL"]);

/**
 * The canonical invariant check. `ok` is false ONLY when the solution
 * confidently concludes a different option set than the stored key. When the
 * solution names no option (`confident: false`), `ok` is true — absence of a
 * readable conclusion is never treated as a contradiction.
 *
 * @param minConfidence lowest confidence that may trigger a mismatch.
 *   "explicit" (default, safest — only block on an explicit answer marker),
 *   "parenthetical" (also act on a trailing "(B)"), or "quoted" (most eager).
 */
export function assertAnswerConsistency(input: {
  type?: string | null;
  correctOptionIds: unknown;
  solution?: string | null;
  options?: unknown;
  minConfidence?: Exclude<ConclusionConfidence, "none">;
}): ConsistencyResult {
  const stored = normalizeKeys(input.correctOptionIds);
  const type = String(input.type || "").toUpperCase();

  if (NON_OPTION_TYPES.has(type)) {
    return { ok: true, confident: false, concluded: [], stored, confidence: "none", reason: "numeric type — no option letters" };
  }

  const { keys: concluded, confidence } = deriveConcludedOption(input.solution, input.options);
  const rank: Record<ConclusionConfidence, number> = { none: 0, quoted: 1, parenthetical: 2, explicit: 3 };
  const threshold = rank[input.minConfidence ?? "explicit"];

  if (concluded.length === 0 || rank[confidence] < threshold) {
    return { ok: true, confident: false, concluded, stored, confidence };
  }

  const same = concluded.join("|") === stored.join("|");
  if (same) {
    return { ok: true, confident: true, concluded, stored, confidence };
  }

  // Only a DISJOINT reading is a true contradiction — "stored A, solution
  // concludes B", with NO option in common. When the sets overlap (the stored
  // answer is among what the solution concludes, e.g. stored [B] vs read
  // [B, D]), the extra letter is almost always parse noise ("option E is
  // wrong") or a genuinely multi-correct solution; we never hard-flag those,
  // because the stored answer IS supported by the solution. An empty stored key
  // is a separate data problem (missing key), not an answer/solution conflict,
  // so it is not flagged here either.
  const storedSet = new Set(stored);
  const overlaps = stored.length > 0 && concluded.some((k) => storedSet.has(k));
  if (stored.length === 0 || overlaps) {
    return {
      ok: true,
      confident: false,
      concluded,
      stored,
      confidence,
      reason:
        stored.length === 0
          ? "no stored answer key to compare (separate data issue)"
          : "stored answer is among the solution's concluded options (extra letters treated as noise)",
    };
  }

  return {
    ok: false,
    confident: true,
    concluded,
    stored,
    confidence,
    reason: `Solution concludes option [${concluded.join(", ")}] but the stored correct answer is [${stored.join(", ") || "none"}].`,
  };
}

export interface WriteConsistencyIssue {
  language: string;
  reason?: string;
  concluded: string[];
  stored: string[];
}

export interface WriteConsistencyAudit {
  /** True when at least one language has a confident answer↔solution contradiction. */
  flagged: boolean;
  issues: WriteConsistencyIssue[];
  /**
   * Spread directly into a Prisma `Question` create/update `data`. It sets
   * `aiAuditStatus = NEEDS_REVIEW` (plus the recorded issues) ONLY when flagged;
   * when not flagged it is `{}` and changes nothing (never clobbers a prior
   * VERIFIED status). This is the ONE shared gate every write path should use so
   * the behaviour is identical everywhere a question can be created or edited.
   */
  auditFields: Record<string, unknown>;
}

/**
 * The single, shared answer↔solution gate for ANY write path (manual editor,
 * AI generation, PYQ, corrections, review, bulk import, …). Per the forensic
 * audit it FLAGS a confident contradiction for administrator review — it never
 * blocks a save and never rewrites the stored answer (the administrator is the
 * final authority). Pure: no I/O; the caller persists `auditFields`.
 */
export function auditWriteConsistency(input: {
  type?: string | null;
  /** Fallback answer when a translation row carries none of its own. */
  correctOptionIds?: unknown;
  translations: Array<{
    language?: string | null;
    solution?: unknown;
    options?: unknown;
    correctOptionIds?: unknown;
  }>;
}): WriteConsistencyAudit {
  const issues: WriteConsistencyIssue[] = [];
  for (const t of input.translations) {
    if (!t.solution || !String(t.solution).trim()) continue;
    const r = assertAnswerConsistency({
      type: input.type ?? undefined,
      correctOptionIds: t.correctOptionIds ?? input.correctOptionIds,
      solution: String(t.solution),
      options: t.options,
    });
    if (!r.ok) {
      issues.push({
        language: t.language ?? "UNKNOWN",
        reason: r.reason,
        concluded: r.concluded,
        stored: r.stored,
      });
    }
  }
  const flagged = issues.length > 0;
  return {
    flagged,
    issues,
    auditFields: flagged
      ? {
          aiAuditStatus: "NEEDS_REVIEW",
          aiAuditIssues: { answerSolutionMismatch: issues },
          aiAuditedAt: new Date(),
        }
      : {},
  };
}

/**
 * A short, admin-facing message describing a flagged answer↔solution mismatch,
 * for interactive editors that BLOCK the save (hard stop) rather than flag it.
 * Returns null when nothing is flagged. The message names the stored answer and
 * the option the solution actually concludes, so the admin can fix it at once.
 */
export function describeMismatch(audit: WriteConsistencyAudit): string | null {
  if (!audit.flagged || audit.issues.length === 0) return null;
  const parts = audit.issues.map((i) => {
    const stored = i.stored.length ? i.stored.join("/") : "—";
    const concluded = i.concluded.length ? i.concluded.join("/") : "—";
    const lang = i.language && i.language !== "UNKNOWN" ? ` (${i.language})` : "";
    return `${lang.trim()} chuna answer "${stored}", par solution option "${concluded}" par pahunchta hai`;
  });
  return (
    "⚠️ Answer aur Solution match nahi kar rahe — save roka gaya. " +
    parts.join("; ") +
    ". Pehle answer ya solution theek karein, phir save karein."
  );
}

/**
 * Index-space adapter for the `ai_chat` quiz bank, whose answer is a single
 * 0-based `correctIndex` and whose options are a string[]. Returns the index
 * the solution concludes when it can be read confidently, else null. The
 * caller (student evaluation) uses this only to DETECT and flag a mismatch
 * against the stored index — never to override it. The stored index remains
 * the source of truth for scoring.
 */
export function deriveConcludedIndex(
  solution: string | null | undefined,
  options: unknown,
  minConfidence: Exclude<ConclusionConfidence, "none"> = "parenthetical"
): number | null {
  const { keys, confidence } = deriveConcludedOption(solution, options);
  const rank: Record<ConclusionConfidence, number> = { none: 0, quoted: 1, parenthetical: 2, explicit: 3 };
  if (keys.length !== 1 || rank[confidence] < rank[minConfidence]) return null;
  const idx = LETTERS.indexOf(keys[0]! as (typeof LETTERS)[number]);
  const optionCount = Array.isArray(options) ? options.length : 4;
  return idx >= 0 && idx < optionCount ? idx : null;
}
