import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateBilingualAnswerKey,
  normalizeCorrectOptionIds,
} from "@/lib/questions/question-integrity";

test("normalizeCorrectOptionIds coerces, de-dupes and sorts", () => {
  assert.deepEqual(normalizeCorrectOptionIds(["B", "A", "A"]), ["A", "B"]);
  assert.deepEqual(normalizeCorrectOptionIds("C"), ["C"]);
  assert.deepEqual(normalizeCorrectOptionIds(null), []);
  assert.deepEqual(normalizeCorrectOptionIds(""), []);
});

test("matching bilingual keys pass", () => {
  const r = validateBilingualAnswerKey([
    { language: "ENGLISH", options: { A: "a", B: "b", C: "c", D: "d" }, correctOptionIds: ["B"] },
    { language: "HINDI", options: { A: "अ", B: "ब", C: "स", D: "द" }, correctOptionIds: ["B"] },
  ]);
  assert.equal(r.ok, true);
});

test("diverging bilingual keys are rejected", () => {
  const r = validateBilingualAnswerKey([
    { language: "ENGLISH", options: { A: "a", B: "b", C: "c", D: "d" }, correctOptionIds: ["B"] },
    { language: "HINDI", options: { A: "अ", B: "ब", C: "स", D: "द" }, correctOptionIds: ["C"] },
  ]);
  assert.equal(r.ok, false);
  assert.ok(r.error && r.error.includes("mismatch"));
});

test("correct id missing from options is rejected", () => {
  const r = validateBilingualAnswerKey([
    { language: "ENGLISH", options: { A: "a", B: "b", C: "c", D: "d" }, correctOptionIds: ["E"] },
  ]);
  assert.equal(r.ok, false);
  assert.ok(r.error && r.error.includes("not present"));
});

test("a not-yet-translated / statement-only row never trips the check", () => {
  const r = validateBilingualAnswerKey([
    { language: "ENGLISH", options: { A: "a", B: "b", C: "c", D: "d" }, correctOptionIds: ["A"] },
    { language: "HINDI", options: {}, correctOptionIds: [] },
  ]);
  assert.equal(r.ok, true);
});

test("legacy language codes normalize before comparison", () => {
  const r = validateBilingualAnswerKey([
    { language: "en", options: { A: "a", B: "b" }, correctOptionIds: ["A"] },
    { language: "hi", options: { A: "अ", B: "ब" }, correctOptionIds: ["A"] },
  ]);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.perLanguage).sort(), ["ENGLISH", "HINDI"]);
});

test("multi-correct sets compare as sets, not order", () => {
  const r = validateBilingualAnswerKey([
    { language: "ENGLISH", options: { A: "a", B: "b", C: "c", D: "d" }, correctOptionIds: ["C", "A"] },
    { language: "HINDI", options: { A: "अ", B: "ब", C: "स", D: "द" }, correctOptionIds: ["A", "C"] },
  ]);
  assert.equal(r.ok, true);
});
