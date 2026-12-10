import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  finalizeOrder,
  normalizeOptions,
  normalizeCorrectIds,
  buildSourceLabel,
} from "../src/lib/questions/ppt-source";

const ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ── §5 ordering / subset ─────────────────────────────────────────────────────

test("§5 finalizeOrder de-duplicates and keeps source order", () => {
  assert.deepEqual(finalizeOrder(["a", "b", "a", "c", "b"]), ["a", "b", "c"]);
});

test("§5 a subset exports only those questions, in SOURCE order", () => {
  // Subset passed out of order — result still follows the source sequence.
  assert.deepEqual(finalizeOrder(["q1", "q2", "q3", "q4"], ["q3", "q1"]), ["q1", "q3"]);
});

test("§5 an empty subset means the whole source (not nothing)", () => {
  assert.deepEqual(finalizeOrder(["q1", "q2"], []), ["q1", "q2"]);
  assert.deepEqual(finalizeOrder(["q1", "q2"], undefined), ["q1", "q2"]);
});

// ── §5 option / key normalisation (one slide must show real options) ─────────

test("§5 normalizeOptions handles object, array-of-strings and array-of-objects", () => {
  assert.deepEqual(normalizeOptions({ a: "x", b: "y" }), { A: "x", B: "y" });
  assert.deepEqual(normalizeOptions(["x", "y"]), { A: "x", B: "y" });
  assert.deepEqual(normalizeOptions([{ key: "C", text: "z" }]), { C: "z" });
});

test("§5 normalizeCorrectIds upper-cases and tolerates scalar or array", () => {
  assert.deepEqual(normalizeCorrectIds("b"), ["B"]);
  assert.deepEqual(normalizeCorrectIds(["a", "c"]), ["A", "C"]);
  assert.deepEqual(normalizeCorrectIds(null), []);
});

test("§5 buildSourceLabel formats a PYQ badge when exam + year are present", () => {
  assert.equal(
    buildSourceLabel({ pyqExam: "NEET", pyqYear: 2023, pyqSource: null, ncertBook: null, category: null }),
    "NEET PYQ – 2023"
  );
  assert.equal(
    buildSourceLabel({ pyqExam: null, pyqYear: null, pyqSource: null, ncertBook: null, category: null }),
    null
  );
});

// ── §5 endpoint + shared renderer wiring ─────────────────────────────────────

test("§5 the by-source endpoint accepts all four source types and a subset", () => {
  const src = readSrc("src/app/api/team/ppt/generate/route.ts");
  assert.ok(/z\.enum\(\["test",\s*"dpp",\s*"exercise",\s*"bank"\]\)/.test(src), "accepts test/dpp/exercise/bank");
  assert.ok(/questionIds/.test(src), "accepts an optional subset of question ids");
  assert.ok(/resolveSourceQuestionIds/.test(src) && /loadPptQuestionItems/.test(src), "resolves then loads the source");
  assert.ok(/renderQuestionsToPptx/.test(src), "renders via the shared renderer");
});

test("§5 the source resolver maps each source to its ordered link table", () => {
  const src = readSrc("src/lib/questions/ppt-source.ts");
  assert.ok(/sectionQuestion\.findMany/.test(src), "test → sectionQuestion");
  assert.ok(/dppQuestion\.findMany/.test(src), "dpp → dppQuestion");
  assert.ok(/exerciseQuestion\.findMany[\s\S]*displayOrder/.test(src), "exercise → exerciseQuestion by displayOrder");
  assert.ok(/questionCollectionItem\.findMany/.test(src), "bank → questionCollectionItem");
});

test("§5 the PPT always uses the current corrected version (live DB read)", () => {
  const src = readSrc("src/lib/questions/ppt-source.ts");
  // loadPptQuestionItems reads translations live each time — no stored snapshot.
  assert.ok(/prisma\.question\.findMany/.test(src), "questions are loaded live");
  assert.ok(/translations:\s*true/.test(src), "live translations (corrected statement/options/key) are read");
});

test("§5 the renderer is shared — the export-ppt route no longer inlines slide building", () => {
  const render = readSrc("src/lib/questions/ppt-render.ts");
  assert.ok(/export async function renderQuestionsToPptx/.test(render), "shared renderer exists");
  assert.ok(/addSlide\(\)/.test(render), "the renderer builds the slides");

  const route = readSrc("src/app/api/team/questions/export-ppt/generate/route.ts");
  assert.ok(/renderQuestionsToPptx/.test(route), "the original route delegates to the shared renderer");
  assert.ok(!/pptx\.addSlide\(\)/.test(route), "the original route no longer inlines slide building");

  // The Question-ID lookup route reuses the shared mapper (no duplicated mapping).
  const lookup = readSrc("src/app/api/team/questions/export-ppt/lookup/route.ts");
  assert.ok(/questionRowToPptItem/.test(lookup), "lookup reuses the shared question→item mapper");
});
