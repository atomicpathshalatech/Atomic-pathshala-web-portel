import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateFinalQualityDecision } from "@/lib/question-qc/decision-engine";
import type {
  ChemicalValidationResult,
  MathematicalValidationResult,
  QuestionSnapshot,
  ReviewDecision,
  SingleModelReview,
} from "@/lib/ai-provider/types";

const snapshot: QuestionSnapshot = {
  statement: "What is the SI unit of force?",
  options: { A: "Newton", B: "Joule", C: "Watt", D: "Pascal" },
  storedAnswer: ["A"],
  solution: "The SI unit of force is the newton.",
  subject: "Physics",
  chapter: "Laws of Motion",
  topic: "Force",
};

const mathOk: MathematicalValidationResult = {
  valid: true,
  syntaxErrors: [],
  arithmeticErrors: [],
  detectedEquations: [],
};
const chemOk: ChemicalValidationResult = {
  valid: true,
  chargeBalanced: true,
  bracketBalanced: true,
  errors: [],
  detectedFormulas: [],
  ionDiscrepancies: [],
};

function review(
  provider: SingleModelReview["provider"],
  decision: ReviewDecision,
  opts: Partial<SingleModelReview> = {}
): SingleModelReview {
  const failed = opts.apiError?.isApiError === true;
  return {
    provider,
    model: `${provider}-test`,
    solvedAnswer: failed ? "" : "A",
    answerMatches: !failed,
    isScientificallyCorrect: true,
    isMathematicallyCorrect: true,
    scientificErrors: [],
    mathematicalErrors: [],
    solutionCorrections: null,
    suggestedQuestion: null,
    suggestedOptions: null,
    suggestedAnswer: null,
    topicCorrections: null,
    ncertAlignment: { supported: true, status: "DIRECT" },
    ambiguityDetected: false,
    multipleCorrectOptionsDetected: false,
    decision,
    rejectionReasons: [],
    confidenceScore: failed ? 0 : 0.9,
    tokenUsage: { inputTokens: 0, outputTokens: 0, durationMs: 0, estimatedCostUsd: 0 },
    ...opts,
  };
}

const FAIL: Partial<SingleModelReview> = {
  apiError: { isApiError: true, errorType: "RATE_LIMIT", message: "503 overloaded" },
};

test("three genuine approvals → APPROVED_BY_ALL, eligible, quorum met", () => {
  const d = evaluateFinalQualityDecision(
    snapshot,
    review("gemini", "APPROVE"),
    review("openai", "APPROVE"),
    review("claude", "APPROVE"),
    mathOk,
    chemOk
  );
  assert.equal(d.finalStatus, "APPROVED_BY_ALL");
  assert.equal(d.eligibleForApproval, true);
  assert.equal(d.reviewQuorum?.approved, 3);
  assert.equal(d.reviewQuorum?.met, true);
  assert.equal(d.reviewQuorum?.abstained, 0);
  assert.equal(d.reviewQuorum?.failed, 0);
});

test("one provider down + two approvals → APPROVED_AFTER_VERIFICATION (not 'by all')", () => {
  const d = evaluateFinalQualityDecision(
    snapshot,
    review("gemini", "APPROVE", FAIL),
    review("openai", "APPROVE"),
    review("claude", "APPROVE"),
    mathOk,
    chemOk
  );
  assert.equal(d.finalStatus, "APPROVED_AFTER_VERIFICATION");
  assert.equal(d.eligibleForApproval, true);
  assert.equal(d.reviewQuorum?.approved, 2);
  assert.equal(d.reviewQuorum?.abstained, 1);
  assert.deepEqual(d.reviewQuorum?.abstainedProviders, ["Gemini"]);
  // The abstaining reviewer is recorded as ABSTAIN, never fabricated as APPROVE.
  assert.equal(d.geminiDecision, "ABSTAIN");
});

test("two providers down → API_FAILURE, never approved on one survivor", () => {
  const d = evaluateFinalQualityDecision(
    snapshot,
    review("gemini", "APPROVE", FAIL),
    review("openai", "APPROVE", FAIL),
    review("claude", "APPROVE"),
    mathOk,
    chemOk
  );
  assert.equal(d.finalStatus, "API_FAILURE");
  assert.equal(d.eligibleForApproval, false);
  assert.equal(d.reviewQuorum?.failed, 2);
  assert.equal(d.reviewQuorum?.met, false);
});

test("conflicting approve vs reject → not eligible", () => {
  const d = evaluateFinalQualityDecision(
    snapshot,
    review("gemini", "APPROVE"),
    review("openai", "REJECT", { rejectionReasons: ["Wrong answer key"] }),
    review("claude", "APPROVE"),
    mathOk,
    chemOk
  );
  assert.equal(d.eligibleForApproval, false);
  assert.equal(d.finalStatus, "REJECTED_BY_OPENAI");
});

test("all three down → API_FAILURE, not eligible", () => {
  const d = evaluateFinalQualityDecision(
    snapshot,
    review("gemini", "APPROVE", FAIL),
    review("openai", "APPROVE", FAIL),
    review("claude", "APPROVE", FAIL),
    mathOk,
    chemOk
  );
  assert.equal(d.finalStatus, "API_FAILURE");
  assert.equal(d.eligibleForApproval, false);
  assert.equal(d.reviewQuorum?.failed, 3);
});
