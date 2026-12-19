import { test } from "node:test";
import assert from "node:assert/strict";
import { buildQuestionGenerationPrompt } from "@/lib/ai-question-engine/prompt-templates";

const base = {
  method: "AI" as const,
  subject: "Physics",
  chapter: "Laws of Motion",
  selectedTopics: ["Newton's Laws"],
  difficultyMix: { EASY: 0, MEDIUM: 1, HARD: 1, ULTRA: 0 },
  questionTypeCounts: { SINGLE_CORRECT: 2 },
  language: "ENGLISH" as const,
};

test("custom instruction is injected with guardrail text (F-08)", () => {
  const p = buildQuestionGenerationPrompt({
    ...base,
    customInstruction: "Emphasize conceptual understanding and include one numerical.",
  });
  assert.ok(p.includes("TEACHER CUSTOM INSTRUCTIONS"));
  assert.ok(p.includes("Emphasize conceptual understanding"));
  // The guardrail that prevents override must be present.
  assert.ok(p.includes("IGNORE that part"));
});

test("no custom instruction → no custom-instruction block", () => {
  const p = buildQuestionGenerationPrompt({ ...base });
  assert.ok(!p.includes("TEACHER CUSTOM INSTRUCTIONS"));
});

test("custom instruction is clamped to 1000 chars (F-08)", () => {
  const long = "x".repeat(5000);
  const p = buildQuestionGenerationPrompt({ ...base, customInstruction: long });
  assert.ok(p.includes("TEACHER CUSTOM INSTRUCTIONS"));
  assert.ok(!p.includes("x".repeat(1001)));
});

test("imageMode NONE disables figures (F-07)", () => {
  const p = buildQuestionGenerationPrompt({ ...base, imageMode: "NONE" });
  assert.ok(p.includes("Figures are DISABLED"));
});

test("figurePreference MANUAL tells the model figures are attached manually (F-07)", () => {
  const p = buildQuestionGenerationPrompt({ ...base, figurePreference: "MANUAL" });
  assert.ok(p.includes("attach figures MANUALLY"));
});

test("default (AUTO, no imageMode) adds no extra figure-policy line", () => {
  const p = buildQuestionGenerationPrompt({ ...base, figurePreference: "AUTO" });
  assert.ok(!p.includes("Figures are DISABLED"));
  assert.ok(!p.includes("attach figures MANUALLY"));
});
