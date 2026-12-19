/**
 * Deterministic, subject-aware difficulty estimator (Finding F-05).
 *
 * WHY THIS EXISTS
 * ---------------
 * The generator asks the model to produce a question at a requested NEET
 * difficulty (EASY | MEDIUM | HARD | ULTRA) and the model *declares* a
 * difficulty back. Per the repair brief's rule 9 ("Never treat a model's
 * self-reported difficulty as proof of actual difficulty") we must not trust
 * that label blindly.
 *
 * This module computes an INDEPENDENT estimate from observable properties of
 * the question (calculation load, reasoning steps, concept breadth, distractor
 * tightness, statement-analysis structure) and lets the caller FLAG a mismatch
 * for human review. It never silently relabels a question.
 *
 * LIMITATIONS (read before trusting a number)
 * --------------------------------------------
 * - This is a transparent heuristic, NOT a calibrated psychometric model. It
 *   has no item-response data behind it. Treat the level as a *review signal*,
 *   not ground truth.
 * - It reads surface features (numbers, units, steps, qualifier words). A
 *   conceptually hard question with a short stem can read "EASY" here; a wordy
 *   trivial question can read harder. That is exactly why mismatches are
 *   flagged for a human, not auto-applied.
 * - Thresholds below are deliberate, documented, and unit-tested for ordering
 *   (trivial recall < multi-step numerical), not tuned against a sample set.
 *
 * The function is pure (no I/O, no imports) so it is cheap to unit-test.
 */

import type { NeetDifficulty } from "./types";

export interface DifficultyEstimateInput {
  statement: string;
  options?: Record<string, string>;
  solution?: string;
  subject?: string;
  questionType?: string;
}

export interface DifficultySignals {
  numericCount: number;
  hasUnits: boolean;
  formulaCount: number;
  stepCount: number;
  stemWordCount: number;
  conceptBreadth: number;
  statementAnalysis: number;
  qualifierCount: number;
  distractorTightness: number;
}

export interface DifficultyEstimate {
  level: NeetDifficulty;
  score: number; // 0 - 100
  signals: DifficultySignals;
}

const LEVEL_ORDER: NeetDifficulty[] = ["EASY", "MEDIUM", "HARD", "ULTRA"];

/** Numeric band boundaries → level. Documented, not statistically calibrated. */
function scoreToLevel(score: number): NeetDifficulty {
  if (score < 25) return "EASY";
  if (score < 50) return "MEDIUM";
  if (score < 75) return "HARD";
  return "ULTRA";
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function normSubject(subject?: string): "PHYSICS" | "CHEMISTRY" | "BIOLOGY" | "OTHER" {
  const s = (subject || "").toUpperCase();
  if (s.includes("PHYS")) return "PHYSICS";
  if (s.includes("CHEM")) return "CHEMISTRY";
  if (s.includes("BIO") || s.includes("BOT") || s.includes("ZOO")) return "BIOLOGY";
  return "OTHER";
}

// Units commonly seen in NEET Physics/Chemistry numericals.
const UNIT_RE =
  /\b(\d+(?:\.\d+)?)\s*(kg|g|mg|m\/s2|m\/s|km\/h|m|cm|mm|nm|s|ms|hz|n|j|kj|w|pa|atm|bar|mol|mmol|k|°c|ev|c|a|v|ω|ohm|t|wb|f|h|l|ml|mol\/l|m)\b/gi;
const FORMULA_RE = /[=∝√∑∫]|\\frac|\^\{|_\{|×10|10\^|\b[a-z]\s*=\s*/gi;
const STEP_RE = /(\n\s*(?:step|चरण)\b)|(\n\s*\d+[.)])|(\n\s*[-•])|⇒|→|=>/gi;
const REASON_RE = /\b(because|therefore|hence|thus|so that|since|as a result|implies|follows that)\b/gi;
// Biology/statement-analysis structure markers.
const STATEMENT_RE =
  /\b(statement\s*[-:]?\s*[ivx1-4]|assertion|reason|which of the following statements|both a and r|column\s*i)\b/gi;
const QUALIFIER_RE = /\b(all|only|none|except|always|never|both|neither|not|incorrect|false|true)\b/gi;

function countMatches(text: string, re: RegExp): number {
  const m = text.match(re);
  return m ? m.length : 0;
}

/** Rough closeness of options: tighter distractors ⇒ harder. 0..1. */
function distractorTightness(options?: Record<string, string>): number {
  if (!options) return 0;
  const vals = Object.values(options).filter((v) => typeof v === "string" && v.trim());
  if (vals.length < 2) return 0;

  // Numeric options: closeness of the numbers ⇒ tightness.
  const nums = vals
    .map((v) => {
      const mm = v.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
      return mm ? parseFloat(mm[0]) : NaN;
    })
    .filter((n) => !Number.isNaN(n));
  if (nums.length === vals.length && nums.length >= 2) {
    const sorted = [...nums].sort((a, b) => a - b);
    const span = sorted[sorted.length - 1]! - sorted[0]!;
    const maxAbs = Math.max(...sorted.map((n) => Math.abs(n)), 1);
    const relSpan = span / maxAbs;
    // Small relative span between options ⇒ tight ⇒ closer to 1.
    return clamp(1 - relSpan, 0, 1);
  }

  // Text options: token overlap between the options ⇒ tightness.
  const tokenSets = vals.map(
    (v) => new Set(v.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 3))
  );
  let pairScore = 0;
  let pairs = 0;
  for (let i = 0; i < tokenSets.length; i++) {
    for (let j = i + 1; j < tokenSets.length; j++) {
      const a = tokenSets[i]!;
      const b = tokenSets[j]!;
      if (!a.size || !b.size) continue;
      let shared = 0;
      a.forEach((w) => {
        if (b.has(w)) shared++;
      });
      pairScore += shared / Math.min(a.size, b.size);
      pairs++;
    }
  }
  return pairs ? clamp(pairScore / pairs, 0, 1) : 0;
}

/**
 * Estimate the actual difficulty of a question from its observable properties.
 * Subject-aware: the same raw signals are weighted differently for Physics,
 * Chemistry and Biology, reflecting how NEET difficulty actually scales in each.
 */
export function estimateDifficulty(input: DifficultyEstimateInput): DifficultyEstimate {
  const statement = input.statement || "";
  const solution = input.solution || "";
  const combined = `${statement}\n${solution}`;

  const numericCount = countMatches(combined, /-?\d+(?:\.\d+)?/g);
  const hasUnits = UNIT_RE.test(combined);
  UNIT_RE.lastIndex = 0;
  const formulaCount = countMatches(combined, FORMULA_RE);
  const stepCount = countMatches(`\n${solution}`, STEP_RE);
  const reasonCount = countMatches(combined, REASON_RE);
  const stemWordCount = statement.trim() ? statement.trim().split(/\s+/).length : 0;
  const statementAnalysis = countMatches(combined, STATEMENT_RE);
  const qualifierCount = countMatches(statement, QUALIFIER_RE);
  const tightness = distractorTightness(input.options);

  // Concept breadth: distinct "content" words in the stem (crude proxy for how
  // many ideas the stem pulls together). Capped so one long stem can't dominate.
  const contentWords = new Set(
    statement
      .toLowerCase()
      .replace(/[^\p{L}\p{N} ]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 5)
  );
  const conceptBreadth = contentWords.size;

  const signals: DifficultySignals = {
    numericCount,
    hasUnits,
    formulaCount,
    stepCount,
    stemWordCount,
    conceptBreadth,
    statementAnalysis,
    qualifierCount,
    distractorTightness: tightness,
  };

  const subject = normSubject(input.subject);
  let score = 0;

  // Shared base: reasoning chain + distractor tightness matter everywhere.
  score += clamp(stepCount * 6, 0, 24);
  score += clamp(reasonCount * 4, 0, 12);
  score += tightness * 14;

  if (subject === "PHYSICS") {
    // Physics difficulty scales with calculation load and formula chaining.
    score += clamp(numericCount * 2.5, 0, 24);
    score += hasUnits ? 6 : 0;
    score += clamp(formulaCount * 4, 0, 20);
    score += clamp(conceptBreadth * 0.6, 0, 10);
  } else if (subject === "CHEMISTRY") {
    // Chemistry: numericals (physical chem) + multi-concept integration.
    score += clamp(numericCount * 2, 0, 18);
    score += hasUnits ? 4 : 0;
    score += clamp(formulaCount * 3, 0, 14);
    score += clamp(conceptBreadth * 1.0, 0, 18);
    score += clamp(statementAnalysis * 5, 0, 10);
  } else if (subject === "BIOLOGY") {
    // Biology: statement analysis, qualifier/exception handling, concept breadth.
    score += clamp(statementAnalysis * 8, 0, 24);
    score += clamp(qualifierCount * 3, 0, 15);
    score += clamp(conceptBreadth * 1.4, 0, 24);
    score += clamp(numericCount * 1.5, 0, 9);
  } else {
    score += clamp(numericCount * 2, 0, 18);
    score += clamp(formulaCount * 3, 0, 12);
    score += clamp(conceptBreadth * 1.0, 0, 15);
    score += clamp(statementAnalysis * 4, 0, 10);
  }

  score = clamp(Math.round(score), 0, 100);

  return { level: scoreToLevel(score), score, signals };
}

export interface DifficultyReconciliation {
  requested: NeetDifficulty;
  estimated: NeetDifficulty;
  bandsApart: number;
  /** Within one band is treated as agreement (heuristic tolerance). */
  agree: boolean;
  /** Human-readable flag when the mismatch is large enough to warrant review. */
  flag: string | null;
}

/**
 * Compare the requested difficulty against the independent estimate.
 * Tolerates a one-band gap (the estimator is heuristic); flags a two-or-more
 * band gap for human review. Does NOT change the stored difficulty.
 */
export function reconcileDifficulty(
  requested: NeetDifficulty,
  estimate: DifficultyEstimate
): DifficultyReconciliation {
  const ri = LEVEL_ORDER.indexOf(requested);
  const ei = LEVEL_ORDER.indexOf(estimate.level);
  const bandsApart = ri >= 0 && ei >= 0 ? Math.abs(ri - ei) : 0;
  const agree = bandsApart <= 1;
  const flag = agree
    ? null
    : `Requested difficulty ${requested} but estimated ${estimate.level} ` +
      `(heuristic score ${estimate.score}/100). Flagged for review — difficulty not auto-changed.`;
  return { requested, estimated: estimate.level, bandsApart, agree, flag };
}
