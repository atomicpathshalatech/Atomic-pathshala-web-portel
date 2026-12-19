import type { QuestionValidationStatus } from "./types";

/**
 * Finding F-01 — explicit, independently computed draft eligibility.
 *
 * Before, the batch worker gated Question-Bank auto-draft on
 * `report.isValid`, which the skip-legacy validation path pre-demotes to
 * `false` for every question — so even questions the multi-model QC engine
 * unanimously APPROVED were stored as NEEDS_REVIEW and never auto-drafted.
 *
 * Eligibility is a product of TWO independent gates, never one pre-demoted
 * boolean:
 *   1. Deterministic structural validity (options, answer-in-options, required
 *      languages, format, picture presence) — from the validator pipeline.
 *   2. The multi-model QC consensus decision (decision-engine) — a question is
 *      only draftable when QC explicitly marked it eligible AND the final QC
 *      status is one of the DRAFTABLE statuses.
 *
 * A missing QC verdict (audit threw / timed out) is NEVER treated as approval
 * (rules 5, 6, 9): it yields NEEDS_REVIEW, not draftable.
 */

/** QC final statuses that are allowed to auto-draft into the Question Bank. */
export const DRAFTABLE_STATUSES: ReadonlySet<string> = new Set([
  "PASSED",
  "APPROVED_BY_ALL",
  "APPROVED_AFTER_VERIFICATION",
]);

export interface QcConsensus {
  /** Final deterministic QC status from the decision engine. */
  finalStatus: string;
  /** True only on unanimous approval of the reviewers that genuinely answered. */
  eligibleForApproval: boolean;
}

export interface DraftEligibilityInput {
  /** True when the pipeline found no MANDATORY structural problem. */
  structurallyValid: boolean;
  /** The pipeline's own status; "FAILED" means a hard structural failure. */
  pipelineStatus: QuestionValidationStatus;
  /** The multi-model QC consensus, or null/undefined when the audit did not run. */
  qc?: QcConsensus | null;
}

export interface DraftEligibilityResult {
  /** The status to persist against the question (real QC reason when available). */
  validationStatus: QuestionValidationStatus;
  /** Whether the question may be auto-saved to the Question Bank as a DRAFT. */
  draftable: boolean;
}

export function resolveDraftEligibility(input: DraftEligibilityInput): DraftEligibilityResult {
  const hardFailed = input.pipelineStatus === "FAILED" || input.structurallyValid === false;

  // No QC verdict → never auto-approve. Keep a structural failure as FAILED,
  // otherwise send to manual review.
  if (!input.qc) {
    return { validationStatus: hardFailed ? "FAILED" : "NEEDS_REVIEW", draftable: false };
  }

  // A hard structural failure can never be overwritten by the QC verdict.
  if (hardFailed) {
    return { validationStatus: "FAILED", draftable: false };
  }

  // Structurally valid: store the real QC reason (APPROVED_BY_ALL /
  // ANSWER_KEY_MISMATCH / SCIENTIFIC_ERROR / TOPIC_MISMATCH / …).
  const status = input.qc.finalStatus as QuestionValidationStatus;
  const draftable = Boolean(input.qc.eligibleForApproval && DRAFTABLE_STATUSES.has(status));
  return { validationStatus: status, draftable };
}
