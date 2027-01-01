import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileExtractedAnswer } from "@/lib/questions/answer-consistency";

const OPTS = {
  A: "K=[A]^{3/2} [B]^{-1} [C]^{1/2}",
  B: "K=[A]^{0} [B]^{2}",
  C: "K=[A]^{1/2} [B]^{1/2} [C]^{-1}",
  D: "K=[A]^{2} [B]^{1}",
};

// Problem 2: AI returns no answer -> result is empty, never "A".
test("no AI answer and no solution verdict -> empty, never A", () => {
  for (const raw of [undefined, null, "", [], {}]) {
    const r = reconcileExtractedAnswer(raw as unknown, "", OPTS);
    assert.deepEqual(r.correctAnswer, [], `expected empty for ${JSON.stringify(raw)}`);
    assert.equal(r.answerVerified, false);
  }
});

// Problem 2: stored/AI answer A but the solution concludes C -> blocked (empty), both shown.
test("AI says A but solution concludes C -> blank + mismatch + both surfaced", () => {
  const r = reconcileExtractedAnswer(
    ["A"],
    "Zero order means total order = 0. Option C gives 1/2 + 1/2 - 1 = 0. Answer: (C).",
    OPTS
  );
  assert.deepEqual(r.correctAnswer, [], "disagreement must leave the answer empty");
  assert.equal(r.answerMismatch, true);
  assert.deepEqual(r.aiSuggestedAnswer, ["A"]);
  assert.deepEqual(r.solutionAnswer, ["C"]);
});

// Agreement fills and marks verified.
test("AI and solution agree on C -> fill + verified", () => {
  const r = reconcileExtractedAnswer(["C"], "Total order is zero. Answer: (C).", OPTS);
  assert.deepEqual(r.correctAnswer, ["C"]);
  assert.equal(r.answerVerified, true);
  assert.equal(r.answerMismatch, false);
});

// Solution alone, explicitly named, fills (single confident source) but not "verified".
test("AI silent, solution explicitly names C -> fill C, not verified", () => {
  const r = reconcileExtractedAnswer([], "Working shows zero order. Answer: (C).", OPTS);
  assert.deepEqual(r.correctAnswer, ["C"]);
  assert.equal(r.answerVerified, false);
});

// AI letter but solution names nothing -> keep AI letter, unverified (never invents a different one).
test("AI says B, solution silent -> keep B unverified", () => {
  const r = reconcileExtractedAnswer(["B"], "Some prose with no final option named.", OPTS);
  assert.deepEqual(r.correctAnswer, ["B"]);
  assert.equal(r.answerVerified, false);
  assert.equal(r.answerMismatch, false);
});
