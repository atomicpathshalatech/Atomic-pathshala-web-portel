import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { scoreAttempt, sameCorrectAnswer, type ScoringQuestion } from "../src/lib/test-engine/question-corrections";

const ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// Simple exact-match scorer for the pure tests (order-insensitive single/multi).
const exactMatch = (correct: string[], selected: string[]) =>
  correct.length === selected.length && [...correct].sort().join() === [...selected].sort().join();

const Q = (id: string, correct: string[], marks = 4, neg = -1): ScoringQuestion => ({
  questionId: id,
  correctOptionIds: correct,
  type: "MCQ",
  correctMarks: marks,
  negativeMarks: neg,
});

// ── §4.3 scoring core ────────────────────────────────────────────────────────

test("§4.3 answer-key change credits a student who matches the new key", () => {
  const questions = [Q("q1", ["C"])]; // key was B, admin changed it to C
  // Student had picked C — under the old key this was wrong (-1); now correct (+4).
  const before = scoreAttempt([Q("q1", ["B"])], { q1: ["C"] }, {}, exactMatch);
  const after = scoreAttempt(questions, { q1: ["C"] }, {}, exactMatch);
  assert.equal(before.score, -1, "old key: C was wrong");
  assert.equal(after.score, 4, "new key: C is now correct — marks added");
  assert.equal(after.isCorrectByQuestion.q1, true);
});

test("§4.3 answer-key change removes marks from a student who matched only the old key", () => {
  const after = scoreAttempt([Q("q1", ["C"])], { q1: ["B"] }, {}, exactMatch);
  assert.equal(after.score, -1, "B no longer matches the corrected key");
});

test("§4.3 statement-missing awards full marks to everyone, whatever they picked", () => {
  // Bonus of 4 for q1 regardless of the selected option; normal scoring skipped.
  const picked = scoreAttempt([Q("q1", ["A"])], { q1: ["D"] }, { q1: 4 }, exactMatch);
  const skipped = scoreAttempt([Q("q1", ["A"])], {}, { q1: 4 }, exactMatch);
  assert.equal(picked.score, 4, "a wrong pick still gets the full bonus");
  assert.equal(skipped.score, 4, "someone who skipped it still gets the full bonus");
  assert.equal(picked.isCorrectByQuestion.q1, true);
});

test("§4.3 a bonus never stacks on top of normal marks for the same question", () => {
  // Even if the student's answer matches the key, the voided question contributes
  // only its single full-marks bonus (4), not 4 + 4.
  const r = scoreAttempt([Q("q1", ["A"], 4)], { q1: ["A"] }, { q1: 4 }, exactMatch);
  assert.equal(r.score, 4);
});

test("§4.3 scoring mixes corrected and untouched questions correctly", () => {
  const questions = [Q("q1", ["A"]), Q("q2", ["B"]), Q("q3", ["C"])];
  const answers = { q1: ["A"], q2: ["A"], q3: ["C"] }; // q1 right, q2 wrong, q3 right
  const bonuses = { q2: 4 }; // q2 voided → full marks
  const r = scoreAttempt(questions, answers, bonuses, exactMatch);
  // q1 +4, q2 bonus +4, q3 +4 = 12
  assert.equal(r.score, 12);
});

test("§4.3 unanswered (and not voided) questions score zero, flagged null", () => {
  const r = scoreAttempt([Q("q1", ["A"]), Q("q2", ["B"])], { q1: [] }, {}, exactMatch);
  assert.equal(r.score, 0);
  assert.equal(r.isCorrectByQuestion.q1, null, "an empty answer is unattempted, not wrong");
  assert.equal("q2" in r.isCorrectByQuestion, false, "a never-touched question is not flagged");
});

test("§4.3 sameCorrectAnswer compares keys order-insensitively", () => {
  assert.equal(sameCorrectAnswer(["A"], ["A"]), true);
  assert.equal(sameCorrectAnswer(["A", "B"], ["B", "A"]), true);
  assert.equal(sameCorrectAnswer(["B"], ["C"]), false);
  assert.equal(sameCorrectAnswer("B", ["B"]), true, "scalar vs single-element array are equal");
  assert.equal(sameCorrectAnswer(null, []), true);
});

// ── §4.1 live tests are locked ───────────────────────────────────────────────

test("§4.1 an attempted / started / published / archived test is not editable", () => {
  const src = readSrc("src/lib/tests/scheduled-publish.ts");
  // isTestEditable blocks all the live cases.
  assert.ok(/attempts > 0[\s\S]*return false/.test(src), "any attempted test is locked");
  assert.ok(/ARCHIVED[\s\S]*return false/.test(src), "archived test is locked");
  // Edit routes enforce the lock with a 409.
  const patch = readSrc("src/app/api/team/tests/[id]/route.ts");
  const questions = readSrc("src/app/api/team/tests/[id]/questions/route.ts");
  assert.ok(/locked[\s\S]*apiError\([^)]*409\)/.test(patch), "PATCH rejects edits to a locked test (409)");
  assert.ok(/locked[\s\S]*apiError\([^)]*409\)/.test(questions), "adding questions to a locked test is rejected (409)");
});

// ── §4.2 question-ID review endpoint ─────────────────────────────────────────

test("§4.2 the review endpoint returns statement, options, key and attempt stats", () => {
  const src = readSrc("src/app/api/team/questions/[id]/review/route.ts");
  assert.ok(/export async function GET/.test(src), "a GET review endpoint exists");
  assert.ok(/statement:\s*true[\s\S]*options:\s*true[\s\S]*correctOptionIds:\s*true/.test(src), "returns statement/options/key");
  assert.ok(/attemptStats/.test(src) && /accuracy/.test(src), "returns per-question attempt stats");
});

// ── §4.3 correction wiring + migration ───────────────────────────────────────

test("§4.3 the correction endpoint records old→new and triggers recompute", () => {
  const src = readSrc("src/app/api/team/questions/[id]/correction/route.ts");
  assert.ok(/applyQuestionCorrection/.test(src), "endpoint applies the correction");
  assert.ok(/answer_key_change/.test(src) && /statement_missing/.test(src), "handles both correction types");
  assert.ok(/oldCorrectAnswer|oldCorrect/.test(src), "records the previous key for the audit");
  assert.ok(/updateMany[\s\S]*correctOptionIds/.test(src), "an answer-key change rewrites the stored key");
});

test("§4.3 the service recomputes across every submitted attempt and is idempotent via a unique bonus", () => {
  const src = readSrc("src/lib/test-engine/question-corrections.ts");
  assert.ok(/status:\s*\{\s*in:\s*\["SUBMITTED",\s*"AUTO_SUBMITTED"\]/.test(src), "targets submitted attempts");
  assert.ok(/attemptBonusMark\.upsert/.test(src), "bonus is upserted (idempotent, no double-award)");
  assert.ok(/recalculated:\s*true/.test(src), "marks the attempt recalculated");
});

test("§4.3 an additive, idempotent migration creates the new tables without applying locally", () => {
  const sql = readSrc("prisma/migrations/20261210120000_question_corrections/migration.sql");
  assert.ok(/CREATE TABLE IF NOT EXISTS "question_corrections"/.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS "attempt_bonus_marks"/.test(sql));
  assert.ok(/ADD COLUMN IF NOT EXISTS "recalculated"/.test(sql), "attempts.recalculated added idempotently");
  assert.ok(/attempt_bonus_marks_attemptId_questionId_key/.test(sql), "unique (attempt, question) for idempotency");
});
