import { test } from "node:test";
import assert from "node:assert/strict";
import { isAnswerCorrect } from "@/lib/test-engine/answer-evaluator";
import { bilingualKeysConflict } from "@/lib/questions/answer-consistency";
import { stripEmbeddedOptions } from "@/lib/questions/structure-parser";

// Problem 3: INTEGER/NUMERIC compared as numbers, not mapped to option letters.
test("INTEGER: correct 0 vs student 1 is WRONG", () => {
  assert.equal(isAnswerCorrect("0", "1", "INTEGER"), false);
});
test("INTEGER: correct 3 vs student 3.0 is RIGHT", () => {
  assert.equal(isAnswerCorrect("3", "3.0", "INTEGER"), true);
});
test("INTEGER/NUMERIC: more numeric equivalences", () => {
  assert.equal(isAnswerCorrect("2", "2", "INTEGER"), true);
  assert.equal(isAnswerCorrect("12", "12.0", "NUMERIC"), true);
  assert.equal(isAnswerCorrect("5", "4", "INTEGER"), false);
  assert.equal(isAnswerCorrect(["3"], "3.0", "INTEGER"), true);
  assert.equal(isAnswerCorrect("0", "0", "INTEGER"), true);
});
test("MCQ behaviour unchanged", () => {
  assert.equal(isAnswerCorrect(["A"], ["A"], "SINGLE_CORRECT"), true);
  assert.equal(isAnswerCorrect(["A"], ["B"], "SINGLE_CORRECT"), false);
  assert.equal(isAnswerCorrect(["1"], ["A"], "SINGLE_CORRECT"), true); // 1 -> A mapping still works for MCQ
});

// Problem 3: EN and Hindi keys differ -> a question cannot go into a test.
test("bilingualKeysConflict flags divergent EN/HI keys", () => {
  assert.equal(bilingualKeysConflict(["A"], ["C"]), true);
  assert.equal(bilingualKeysConflict(["A"], ["A"]), false);
  assert.equal(bilingualKeysConflict(["1"], ["A"]), false); // "1" == "A" after normalisation
  assert.equal(bilingualKeysConflict(["A", "B"], ["B", "A"]), false); // order-insensitive
  assert.equal(bilingualKeysConflict([], ["C"]), false); // one side empty -> no conflict
  assert.equal(bilingualKeysConflict(["A"], []), false);
});

// Problem 3: a cleaner must never delete a question's text.
test("stripEmbeddedOptions keeps the real stem and never empties a statement", () => {
  const stmt = "Which of the following rate law expression represent zero order reaction :-";
  assert.equal(stripEmbeddedOptions(stmt, null).cleanStem, stmt);
  // Pure option text with no stem must not come back empty.
  const onlyOptions = "(A) 3 (B) 4 (C) 5 (D) 6";
  const out = stripEmbeddedOptions(onlyOptions, null).cleanStem;
  assert.ok(out.trim().length > 0, "stem must not be empty");
});
