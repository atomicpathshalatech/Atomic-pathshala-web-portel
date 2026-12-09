import test from "node:test";
import assert from "node:assert/strict";
import { stripEmbeddedOptions, normalizeQuestionStatement } from "../src/lib/questions/structure-parser";
import { renderFormulaContent } from "../src/lib/test-portal/formula";
import { hasValidQuestionStatement, resolveTestQuestionTranslations } from "../src/lib/questions/question-integrity";

test("stripEmbeddedOptions never blanks out a non-empty statement", () => {
  const onlyOptionsLike = "(A) Option one\n(B) Option two\n(C) Option three\n(D) Option four";
  const res = stripEmbeddedOptions(onlyOptionsLike);
  assert.ok(res.cleanStem.trim().length > 0, "cleanStem must not be empty");
});

test("AI-generated question with math, chemical notation, and bilingual text preserves statements", () => {
  const en = "Calculate the pH of $0.01\\text{ M } \\text{H}_2\\text{SO}_4$ at $25^\\circ\\text{C}$.";
  const hi = "$25^\\circ\\text{C}$ पर $0.01\\text{ M } \\text{H}_2\\text{SO}_4$ का pH ज्ञात कीजिए।";

  const translations = [
    {
      language: "english",
      statement: en,
      options: { A: "1.7", B: "2.0", C: "3.0", D: "4.0" },
      correctOptionIds: ["A"],
      solution: "",
    },
    {
      language: "HINDI",
      statement: hi,
      options: { A: "1.7", B: "2.0", C: "3.0", D: "4.0" },
      correctOptionIds: ["A"],
      solution: null,
    },
  ];

  assert.equal(hasValidQuestionStatement(translations), true);
  const resolved = resolveTestQuestionTranslations(translations);
  assert.equal(resolved.body, en);
  assert.equal(resolved.bodyHi, hi);
  assert.ok(renderFormulaContent(en).includes("katex"));
  assert.ok(renderFormulaContent(hi).includes("katex"));
});

test("resolveTestQuestionTranslations skips empty-statement translations and falls back to valid Hindi", () => {
  const translations = [
    {
      language: "ENGLISH",
      statement: "   ",
      options: { A: "1", B: "2", C: "3", D: "4" },
      correctOptionIds: ["A"],
      solution: null,
    },
    {
      language: "HINDI",
      statement: "शुद्ध जल का pH क्या है?",
      options: { A: "7", B: "5", C: "9", D: "1" },
      correctOptionIds: ["A"],
      solution: null,
    },
  ];

  assert.equal(hasValidQuestionStatement(translations), true);
  const resolved = resolveTestQuestionTranslations(translations);
  assert.equal(resolved.body, "शुद्ध जल का pH क्या है?");
  assert.equal(resolved.bodyHi, "शुद्ध जल का pH क्या है?");
});

test("hasValidQuestionStatement rejects questions with no non-empty statements", () => {
  assert.equal(hasValidQuestionStatement([]), false);
  assert.equal(hasValidQuestionStatement([{ language: "ENGLISH", statement: "   " }]), false);
});

test("normalizeQuestionStatement preserves Statement-Based stems", () => {
  const stmt = `Consider the following statements:
Statement I: Benzene undergoes electrophilic substitution.
Statement II: Benzene has $6\\pi$ electrons.
Choose the correct answer from the options given below:
(A) Both I and II are true
(B) Both I and II are false
(C) I is true, II is false
(D) I is false, II is true`;

  const res = normalizeQuestionStatement(stmt, "STATEMENT_BASED");
  assert.ok(res.cleanStatement.includes("Statement I"), "Statement I must survive");
  assert.ok(res.cleanStatement.includes("Statement II"), "Statement II must survive");
});
