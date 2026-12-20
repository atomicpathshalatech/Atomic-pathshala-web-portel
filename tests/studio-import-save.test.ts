import test from "node:test";
import assert from "node:assert/strict";
import { mergeSavedQuestionIntoStudioEntry, persistImportedQuestionToTest, type StudioQuestionEntryLike } from "../src/lib/questions/studio-state";

const baseEntry: StudioQuestionEntryLike = {
  questionNumber: 1,
  subject: "Chemistry",
  difficulty: "MEDIUM",
  type: "SINGLE_CORRECT",
  marks: 4,
  negativeMarks: 1,
  statementEn: "",
  statementHi: "",
  optionAEn: "",
  optionBEn: "",
  optionCEn: "",
  optionDEn: "",
  optionAHi: "",
  optionBHi: "",
  optionCHi: "",
  optionDHi: "",
  correctOption: "A",
  solutionEn: "",
  solutionHi: "",
  isSaved: false,
};

test("F3: mergeSavedQuestionIntoStudioEntry updates flat statements from saved.translations (survives slot switch)", () => {
  const saved = {
    id: "q-123",
    questionCode: "C26009999",
    subject: "Chemistry",
    translations: [
      { language: "english", statement: "Updated EN stem", options: { A: "1", B: "2", C: "3", D: "4" }, correctOptionIds: ["B"], solution: "Sol EN" },
      { language: "HINDI", statement: "Updated HI stem", options: { A: "1h", B: "2h", C: "3h", D: "4h" }, correctOptionIds: ["B"], solution: "Sol HI" },
    ],
  };

  const merged = mergeSavedQuestionIntoStudioEntry(baseEntry, saved, 1, "Chemistry");
  assert.equal(merged.isSaved, true);
  assert.equal(merged.statementEn, "Updated EN stem");
  assert.equal(merged.statementHi, "Updated HI stem");
  assert.equal(merged.optionBEn, "2");
  assert.equal(merged.correctOption, "B");
  assert.equal(merged.solutionEn, "Sol EN");
});

test("F3: Hindi-only saved question does not fabricate English statement", () => {
  const saved = {
    id: "q-hi",
    translations: [
      { language: "HINDI", statement: "केवल हिंदी प्रश्न", options: { A: "क", B: "ख", C: "ग", D: "घ" }, correctOptionIds: ["C"] },
    ],
  };
  const merged = mergeSavedQuestionIntoStudioEntry(baseEntry, saved, 2, "Biology");
  assert.equal(merged.statementEn, "");
  assert.equal(merged.statementHi, "केवल हिंदी प्रश्न");
  assert.equal(merged.correctOption, "C");
});

test("F3: persistImportedQuestionToTest handles success, API failure, and 409 duplicate", async () => {
  const okRes = await persistImportedQuestionToTest({
    testId: "t1",
    questionId: "q1",
    fetchImpl: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { added: 1, rejected: { alreadyAdded: [], duplicates: [] } } }),
    })) as unknown as typeof fetch,
  });
  assert.equal(okRes.ok, true);

  const failRes = await persistImportedQuestionToTest({
    testId: "t1",
    questionId: "q1",
    fetchImpl: (async () => ({
      ok: false,
      status: 500,
      json: async () => ({ success: false, error: "DB unavailable" }),
    })) as unknown as typeof fetch,
  });
  assert.equal(failRes.ok, false);
  if (!failRes.ok) assert.equal(failRes.isDuplicate, false);

  const dupRes = await persistImportedQuestionToTest({
    testId: "t1",
    questionId: "q1",
    fetchImpl: (async () => ({
      ok: false,
      status: 409,
      json: async () => ({ success: false, error: "Duplicate Question Detected" }),
    })) as unknown as typeof fetch,
  });
  assert.equal(dupRes.ok, false);
  if (!dupRes.ok) assert.equal(dupRes.isDuplicate, true);
});
