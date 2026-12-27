import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveConcludedOption,
  assertAnswerConsistency,
  deriveConcludedIndex,
  normalizeKeys,
  auditWriteConsistency,
  describeMismatch,
} from "@/lib/questions/answer-consistency";

const OPTS = { A: "4 N", B: "8 N", C: "16 N", D: "2 N" };
const OPTS_ARR = ["4 N", "8 N", "16 N", "2 N"];

// ── normalizeKeys ────────────────────────────────────────────────────────────
test("normalizeKeys handles letters, numbers, dupes, order", () => {
  assert.deepEqual(normalizeKeys(["B", "A", "A"]), ["A", "B"]);
  assert.deepEqual(normalizeKeys("3"), ["C"]); // 1-based number → letter
  assert.deepEqual(normalizeKeys(["2", "4"]), ["B", "D"]);
  assert.deepEqual(normalizeKeys(null), []);
  assert.deepEqual(normalizeKeys(""), []);
});

// ── deriveConcludedOption: each correct option A/B/C/D (brief 5.4) ────────────
for (const [letter, phrase] of [
  ["A", "Final Answer : Option (A)"],
  ["B", "Final Answer : Option (B)"],
  ["C", "Final Answer : Option (C)"],
  ["D", "Final Answer : Option (D)"],
] as const) {
  test(`explicit 'Final Answer: Option (${letter})' is read as ${letter}`, () => {
    const r = deriveConcludedOption(`...working...\n${phrase}`, OPTS);
    assert.deepEqual(r.keys, [letter]);
    assert.equal(r.confidence, "explicit");
  });
}

test("numeric 'answer is 3' maps to C", () => {
  const r = deriveConcludedOption("Therefore the answer is 3.", OPTS);
  assert.deepEqual(r.keys, ["C"]);
  assert.equal(r.confidence, "explicit");
});

test("Hindi 'अंतिम उत्तर : विकल्प (B)' is read as B", () => {
  const r = deriveConcludedOption("हल ... अंतिम उत्तर : विकल्प (B)", OPTS);
  assert.deepEqual(r.keys, ["B"]);
  assert.equal(r.confidence, "explicit");
});

test("the LAST explicit conclusion wins (ignores earlier mentions)", () => {
  const r = deriveConcludedOption(
    "Option (A) looks tempting but is wrong. Final Answer : Option (C)",
    OPTS
  );
  assert.deepEqual(r.keys, ["C"]);
});

test("multi-correct 'options B and D' is read as a set", () => {
  const r = deriveConcludedOption("Both statements hold, so the answer is (B) and (D).", OPTS);
  assert.deepEqual(r.keys, ["B", "D"]);
  assert.equal(r.confidence, "explicit");
});

test("'answer is B and energy...' is read as B, NOT [B,E] (word-initial guard)", () => {
  const r = deriveConcludedOption("Hence the correct answer is B and energy is conserved here.", OPTS);
  assert.deepEqual(r.keys, ["B"]);
  assert.equal(r.confidence, "explicit");
});

test("'answer is C and double-counting...' is not read as [C,D]", () => {
  const r = deriveConcludedOption("Therefore the answer is C and dividing further changes nothing.", OPTS);
  assert.deepEqual(r.keys, ["C"]);
});

test("'Band D' (word) does not become the set [B,D]", () => {
  const r = deriveConcludedOption("The marching Band D played; so the final answer is A.", OPTS);
  assert.deepEqual(r.keys, ["A"]);
});

test("real pair still works: 'the answer is B and D'", () => {
  const r = deriveConcludedOption("After checking each, the answer is B and D.", OPTS);
  assert.deepEqual(r.keys, ["B", "D"]);
});

test("prose with no option named → confidence none (never a false mismatch)", () => {
  const r = deriveConcludedOption("The net force balances out and the body stays in equilibrium.", OPTS);
  assert.deepEqual(r.keys, []);
  assert.equal(r.confidence, "none");
});

test("lowercase 'a' inside a word is NOT read as option A", () => {
  const r = deriveConcludedOption("The result is a mixture of gases with no clear majority.", OPTS);
  assert.equal(r.confidence, "none");
});

test("quoted option text fallback when exactly one option text appears", () => {
  const r = deriveConcludedOption("Computing the vector sum gives 16 N for the resultant.", OPTS);
  assert.deepEqual(r.keys, ["C"]);
  assert.equal(r.confidence, "quoted");
});

// ── assertAnswerConsistency: the invariant gate ──────────────────────────────
test("MATCH: stored key equals the solution's conclusion → ok", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["B"],
    solution: "Resultant is 8 N. Final Answer : Option (B)",
    options: OPTS,
  });
  assert.equal(r.ok, true);
  assert.equal(r.confident, true);
});

test("MISMATCH: stored A but solution concludes B → blocked", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["A"],
    solution: "Resultant is 8 N. Final Answer : Option (B)",
    options: OPTS,
  });
  assert.equal(r.ok, false);
  assert.equal(r.confident, true);
  assert.deepEqual(r.concluded, ["B"]);
  assert.deepEqual(r.stored, ["A"]);
  assert.ok(r.reason && r.reason.includes("Solution concludes"));
});

test("unreadable solution never blocks (confident:false, ok:true)", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["A"],
    solution: "By symmetry the forces cancel.",
    options: OPTS,
  });
  assert.equal(r.ok, true);
  assert.equal(r.confident, false);
});

test("INTEGER/NUMERICAL questions are skipped", () => {
  for (const type of ["INTEGER", "NUMERICAL", "NUMERIC"]) {
    const r = assertAnswerConsistency({ type, correctOptionIds: ["12"], solution: "x = 12" });
    assert.equal(r.ok, true);
    assert.equal(r.confident, false);
  }
});

test("a single confident reading cannot invalidate a multi-correct stored key", () => {
  const r = assertAnswerConsistency({
    type: "MULTIPLE_CORRECT",
    correctOptionIds: ["B", "D"],
    solution: "Clearly Final Answer : Option (B).",
    options: OPTS,
  });
  assert.equal(r.ok, true);
  assert.equal(r.confident, false);
});

test("non-existent extra letter is dropped, leaving a clean confident match", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["B"],
    solution: "Option B is correct. Final Answer : Option (B) and E would need ionisation.",
    options: OPTS,
  });
  // E is not a real option here, so it is clamped away → solution reads [B],
  // which matches the stored key: a confident, correct match (no false mismatch).
  assert.equal(r.ok, true);
  assert.equal(r.confident, true);
  assert.deepEqual(r.concluded, ["B"]);
});

test("overlap with a REAL extra option is not a mismatch (stored [B] vs read [B,C])", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["B"],
    solution: "After analysis the answer is B and C are both plausible.",
    options: OPTS,
  });
  assert.equal(r.ok, true);
  assert.equal(r.confident, false); // overlap (B shared) → not a confident conflict
});

test("disjoint multi is still caught: stored [D] vs read [A,B]", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["D"],
    solution: "The answer is A and B are the valid pair here.",
    options: OPTS,
  });
  assert.equal(r.ok, false);
  assert.equal(r.confident, true);
});

test("empty stored key is not treated as an answer/solution conflict", () => {
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: [],
    solution: "Final Answer : Option (B)",
    options: OPTS,
  });
  assert.equal(r.ok, true);
  assert.equal(r.confident, false);
});

test("ASSERTION_REASON single-correct mismatch is caught", () => {
  const r = assertAnswerConsistency({
    type: "ASSERTION_REASON",
    correctOptionIds: ["A"],
    solution: "A is true, R is true and R correctly explains A. Correct option: (A)",
    options: OPTS,
  });
  assert.equal(r.ok, true); // stored A, concluded A
  const bad = assertAnswerConsistency({
    type: "ASSERTION_REASON",
    correctOptionIds: ["C"],
    solution: "A is true, R is true and R correctly explains A. Correct option: (A)",
    options: OPTS,
  });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.concluded, ["A"]);
});

test("minConfidence guards the quoted fallback from blocking by default", () => {
  // Default minConfidence is "explicit", so a mere quoted-text hit must NOT block.
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["A"],
    solution: "The resultant comes out to 16 N after adding the vectors.",
    options: OPTS,
  });
  assert.equal(r.ok, true);
  assert.equal(r.confident, false);
});

// ── deriveConcludedIndex: ai_chat quiz adapter (0-based) ──────────────────────
test("index adapter: solution concluding C → index 2", () => {
  assert.equal(deriveConcludedIndex("Final Answer : Option (C)", OPTS_ARR), 2);
});

test("index adapter: parenthetical trailing (D) → index 3", () => {
  assert.equal(deriveConcludedIndex("...hence the pressure is highest, (D).", OPTS_ARR), 3);
});

test("index adapter: unreadable solution → null (keep stored index)", () => {
  assert.equal(deriveConcludedIndex("Energy is conserved throughout.", OPTS_ARR), null);
});

test("index adapter: out-of-range letter for a 4-option quiz → null", () => {
  assert.equal(deriveConcludedIndex("Final Answer : Option (F)", OPTS_ARR), null);
});

// ── #1 student-eval safety: explicit marker required ──────────────────────────
test("index adapter: bare trailing (1) is NOT treated as the answer at explicit", () => {
  // A trailing "(1)" is usually a step/figure/citation number, not the answer.
  assert.equal(deriveConcludedIndex("See step (1) above; the forces balance.", OPTS_ARR, "explicit"), null);
});

test("index adapter: explicit marker still reconciles at explicit", () => {
  assert.equal(deriveConcludedIndex("Working... Final Answer : Option (B)", OPTS_ARR, "explicit"), 1);
});

// ── #2 clamp to real options ──────────────────────────────────────────────────
test("concluded letter that is not a real option is dropped (E in a 4-option set)", () => {
  const r = deriveConcludedOption("Clearly, Final Answer : Option (E)", OPTS);
  assert.deepEqual(r.keys, []);
  assert.equal(r.confidence, "none");
});

test("clamp keeps valid letters and drops only the invalid one", () => {
  const r = deriveConcludedOption("Hence the answer is B and E too were considered.", OPTS);
  // "B and E": E is not a real option here → only B survives.
  assert.deepEqual(r.keys, ["B"]);
});

// ── #3 prefer an explicit option letter over a bare number ────────────────────
test("letter wins over a bare number: 'ans is 3 ... Final Answer: Option B' → B", () => {
  const r = deriveConcludedOption("The ans is 3 somewhere. Final Answer : Option B", OPTS);
  assert.deepEqual(r.keys, ["B"]);
});

// ── Forensic audit: stored answer is the single source of truth (flag, never override) ──
test("a disjoint solution FLAGS but never rewrites the stored answer", () => {
  // Admin verified C; a solution concludes A. The result flags the conflict and
  // still reports the stored answer unchanged as ["C"] — callers must keep it.
  const r = assertAnswerConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["C"],
    options: OPTS,
    solution: "Working through it, Final Answer : Option A",
  });
  assert.equal(r.ok, false);
  assert.equal(r.confident, true);
  assert.deepEqual(r.stored, ["C"]); // stored answer is preserved, not replaced
  assert.deepEqual(r.concluded, ["A"]);
});

test("index adapter DETECTS the solution's option for flagging (eval must not override)", () => {
  // The caller uses this only to detect+log a mismatch; the stored correctIndex
  // stays authoritative. Here stored would be 2 (C) but the solution says A.
  assert.equal(deriveConcludedIndex("Hence, Final Answer : Option A", OPTS_ARR, "explicit"), 0);
});

// ── Answer-change audit trail: the equality the engine uses to log a change ──
test("answer-change detection via normalizeKeys equality", () => {
  const same = normalizeKeys(["C"]).join("|") === normalizeKeys(["C"]).join("|");
  const changed = normalizeKeys(["C"]).join("|") !== normalizeKeys(["A"]).join("|");
  assert.equal(same, true); // re-saving the same answer is NOT a change
  assert.equal(changed, true); // C → A is a real change (must be audited)
});

// ── Shared write gate auditWriteConsistency (used by every write path) ──
test("auditWriteConsistency flags a confident mismatch and yields NEEDS_REVIEW fields", () => {
  const r = auditWriteConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["C"],
    translations: [
      { language: "ENGLISH", solution: "Hence, Final Answer : Option A", options: OPTS },
    ],
  });
  assert.equal(r.flagged, true);
  assert.equal(r.issues.length, 1);
  assert.equal(r.issues[0]!.language, "ENGLISH");
  assert.equal((r.auditFields as any).aiAuditStatus, "NEEDS_REVIEW");
});

test("auditWriteConsistency returns empty auditFields when consistent", () => {
  const r = auditWriteConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["B"],
    translations: [
      { language: "ENGLISH", solution: "Working it out, Final Answer : Option B", options: OPTS },
      { language: "HINDI", solution: "अतः अंतिम उत्तर : विकल्प (B)", options: OPTS },
    ],
  });
  assert.equal(r.flagged, false);
  assert.deepEqual(r.auditFields, {}); // nothing to clobber on the question row
});

test("auditWriteConsistency honours a per-translation answer override", () => {
  const r = auditWriteConsistency({
    correctOptionIds: ["A"], // fallback
    translations: [
      // this row carries its own key B, matching its solution → consistent
      { language: "ENGLISH", correctOptionIds: ["B"], solution: "Final Answer : Option B", options: OPTS },
    ],
  });
  assert.equal(r.flagged, false);
});

test("auditWriteConsistency skips numeric types", () => {
  const r = auditWriteConsistency({
    type: "INTEGER",
    correctOptionIds: ["12"],
    translations: [{ language: "ENGLISH", solution: "The answer is 3 steps, so 12.", options: {} }],
  });
  assert.equal(r.flagged, false);
});

// ── describeMismatch: the admin-facing hard-block message ──
test("describeMismatch returns a clear block message naming stored vs concluded", () => {
  const audit = auditWriteConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["C"],
    translations: [{ language: "ENGLISH", solution: "Hence, Final Answer : Option A", options: OPTS }],
  });
  const msg = describeMismatch(audit);
  assert.ok(msg, "expected a message for a flagged mismatch");
  assert.match(msg!, /save roka gaya/i);
  assert.match(msg!, /"C"/); // stored answer named
  assert.match(msg!, /"A"/); // concluded option named
});

test("describeMismatch returns null when nothing is flagged", () => {
  const audit = auditWriteConsistency({
    type: "SINGLE_CORRECT",
    correctOptionIds: ["B"],
    translations: [{ language: "ENGLISH", solution: "Final Answer : Option B", options: OPTS }],
  });
  assert.equal(describeMismatch(audit), null);
});

// ── Engine PUT invariant: a missing answer must preserve the stored one ──
test("missing incoming answer resolves to stored (never 'A')", () => {
  // Mirrors the engine PUT rule: incomingAnswer=false → keep existing.
  const correctAnswer = undefined;
  const incomingAnswer =
    correctAnswer !== undefined &&
    correctAnswer !== null &&
    !(Array.isArray(correctAnswer) && (correctAnswer as unknown[]).length === 0);
  const existingStored = ["C"];
  const resolved = incomingAnswer ? correctAnswer : null;
  const effective = resolved ?? existingStored;
  assert.deepEqual(effective, ["C"]); // NOT ["A"]
});
