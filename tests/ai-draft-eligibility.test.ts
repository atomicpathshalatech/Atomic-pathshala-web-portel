import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveDraftEligibility, DRAFTABLE_STATUSES } from "@/lib/ai-question-engine/draft-eligibility";

/**
 * Finding F-01 — AI question auto-draft eligibility.
 *
 * Verifies that a question becomes DRAFTABLE only when it is BOTH structurally
 * valid AND approved by the multi-model QC consensus, and that the pre-demoted
 * pipeline `isValid` no longer blocks QC-approved questions from drafting.
 */
describe("F-01 draft eligibility", () => {
  it("drafts a structurally valid, unanimously approved question", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW", // pipeline pre-demotes this in skip-legacy mode
      qc: { finalStatus: "APPROVED_BY_ALL", eligibleForApproval: true },
    });
    assert.equal(r.draftable, true);
    assert.equal(r.validationStatus, "APPROVED_BY_ALL");
  });

  it("drafts an APPROVED_AFTER_VERIFICATION (one reviewer abstained) question", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: { finalStatus: "APPROVED_AFTER_VERIFICATION", eligibleForApproval: true },
    });
    assert.equal(r.draftable, true);
    assert.equal(r.validationStatus, "APPROVED_AFTER_VERIFICATION");
  });

  it("never drafts a structural failure, even if QC approves", () => {
    const r = resolveDraftEligibility({
      structurallyValid: false,
      pipelineStatus: "FAILED",
      qc: { finalStatus: "APPROVED_BY_ALL", eligibleForApproval: true },
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "FAILED");
  });

  it("does not draft on answer-key mismatch and keeps the real reason", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: { finalStatus: "ANSWER_KEY_MISMATCH", eligibleForApproval: false },
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "ANSWER_KEY_MISMATCH");
  });

  it("does not draft on topic mismatch", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: { finalStatus: "TOPIC_MISMATCH", eligibleForApproval: false },
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "TOPIC_MISMATCH");
  });

  it("does not draft on scientific error", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: { finalStatus: "SCIENTIFIC_ERROR", eligibleForApproval: false },
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "SCIENTIFIC_ERROR");
  });

  it("never auto-approves when the QC audit did not run (provider failure)", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: null,
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "NEEDS_REVIEW");
  });

  it("keeps FAILED when the audit did not run but structure already failed", () => {
    const r = resolveDraftEligibility({
      structurallyValid: false,
      pipelineStatus: "FAILED",
      qc: null,
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "FAILED");
  });

  it("does not draft when QC status is approved-looking but eligibleForApproval is false", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: { finalStatus: "APPROVED_BY_ALL", eligibleForApproval: false },
    });
    assert.equal(r.draftable, false);
  });

  it("sends MANUAL_REVIEW_REQUIRED to review, not draft", () => {
    const r = resolveDraftEligibility({
      structurallyValid: true,
      pipelineStatus: "NEEDS_REVIEW",
      qc: { finalStatus: "MANUAL_REVIEW_REQUIRED", eligibleForApproval: false },
    });
    assert.equal(r.draftable, false);
    assert.equal(r.validationStatus, "MANUAL_REVIEW_REQUIRED");
  });

  it("DRAFTABLE set is exactly the three approved statuses", () => {
    assert.equal(DRAFTABLE_STATUSES.has("PASSED"), true);
    assert.equal(DRAFTABLE_STATUSES.has("APPROVED_BY_ALL"), true);
    assert.equal(DRAFTABLE_STATUSES.has("APPROVED_AFTER_VERIFICATION"), true);
    assert.equal(DRAFTABLE_STATUSES.has("NEEDS_REVIEW"), false);
    assert.equal(DRAFTABLE_STATUSES.has("ANSWER_KEY_MISMATCH"), false);
  });
});
