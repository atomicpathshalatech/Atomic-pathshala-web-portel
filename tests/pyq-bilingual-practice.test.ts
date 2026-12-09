import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  alignOptionsOrder,
  buildBilingualQuestionContent,
  findTranslationByLang,
} from "../src/lib/pyq/bilingual-practice";
import { extractCorrectOptionKeys, isAnswerCorrect } from "../src/lib/test-engine/answer-evaluator";

test("findTranslationByLang matches case-insensitive English and Hindi codes", () => {
  const rows = [
    { language: "english", statement: "What is the SI unit of force?", options: { A: "Newton", B: "Joule" } },
    { language: "HINDI", statement: "बल का SI मात्रक क्या है?", options: { A: "न्यूटन", B: "जूल" } },
  ];

  const en = findTranslationByLang(rows, "ENGLISH");
  const hi = findTranslationByLang(rows, "HINDI");
  assert.equal(en?.statement, "What is the SI unit of force?");
  assert.equal(hi?.statement, "बल का SI मात्रक क्या है?");
});

test("buildBilingualQuestionContent preserves identical option ordering across languages", () => {
  const result = buildBilingualQuestionContent([
    {
      language: "ENGLISH",
      statement: "Choose the correct option.",
      options: { A: "First", B: "Second", C: "Third", D: "Fourth" },
    },
    {
      language: "HINDI",
      statement: "सही विकल्प चुनें।",
      // Intentionally out-of-order keys in Hindi JSON
      options: { D: "चौथा", B: "दूसरा", A: "पहला", C: "तीसरा" },
    },
  ]);

  assert.ok(result);
  assert.deepEqual(
    result.translations.ENGLISH?.options.map((o) => o.key),
    ["A", "B", "C", "D"]
  );
  assert.deepEqual(
    result.translations.HINDI?.options.map((o) => o.key),
    ["A", "B", "C", "D"]
  );
  assert.deepEqual(
    result.translations.HINDI?.options.map((o) => o.text),
    ["पहला", "दूसरा", "तीसरा", "चौथा"]
  );
});

test("buildBilingualQuestionContent handles missing Hindi translation gracefully without blank options", () => {
  const result = buildBilingualQuestionContent([
    {
      language: "ENGLISH",
      statement: "Only English statement",
      options: { A: "Opt A", B: "Opt B" },
    },
  ]);

  assert.ok(result);
  assert.equal(result.primaryStatement, "Only English statement");
  assert.ok(result.translations.ENGLISH);
  assert.equal(result.translations.HINDI, undefined);
});

test("buildBilingualQuestionContent falls back to English options when Hindi options are empty", () => {
  const result = buildBilingualQuestionContent([
    {
      language: "ENGLISH",
      statement: "English statement",
      options: { A: "10", B: "20" },
    },
    {
      language: "HINDI",
      statement: "हिंदी कथन",
      options: {},
    },
  ]);

  assert.ok(result);
  assert.deepEqual(result.translations.HINDI?.options, [
    { key: "A", text: "10" },
    { key: "B", text: "20" },
  ]);
});

test("alignOptionsOrder keeps extra keys after reference keys", () => {
  const aligned = alignOptionsOrder(
    [
      { key: "C", text: "3" },
      { key: "A", text: "1" },
      { key: "B", text: "2" },
    ],
    [
      { key: "A", text: "One" },
      { key: "B", text: "Two" },
    ]
  );
  assert.deepEqual(
    aligned.map((o) => o.key),
    ["A", "B", "C"]
  );
});

test("answer evaluation remains identical regardless of UI language", () => {
  const question = {
    type: "SINGLE_CORRECT",
    translations: [
      { language: "ENGLISH", statement: "Q", options: { A: "1", B: "2" }, correctOptionIds: ["B"] },
      { language: "HINDI", statement: "प्र", options: { A: "१", B: "२" }, correctOptionIds: ["B"] },
    ],
  };
  const keys = extractCorrectOptionKeys(question);
  assert.deepEqual(keys, ["B"]);
  assert.equal(isAnswerCorrect(keys, ["B"], "SINGLE_CORRECT"), true);
  assert.equal(isAnswerCorrect(keys, ["A"], "SINGLE_CORRECT"), false);
});

test("PyqPractice renders compact [ हिंदी ] [ English ] toggle next to Q number with English default", () => {
  const componentPath = path.join(process.cwd(), "src/components/student/PyqPractice.tsx");
  const src = fs.readFileSync(componentPath, "utf8");

  // Default language is ENGLISH
  assert.match(src, /useState<PyqLang>\("ENGLISH"\)/);
  // Header contains Q{index + 1} and [ हिंदी ] [ English ] buttons in order
  const headerStart = src.indexOf("Q{index + 1}");
  assert.ok(headerStart !== -1, "Question number Q{index + 1} should exist");
  const hindiMatch = src.slice(headerStart).match(/>\s*हिंदी\s*</);
  const englishMatch = src.slice(headerStart).match(/>\s*English\s*</);
  assert.ok(hindiMatch?.index !== undefined && englishMatch?.index !== undefined, "Both हिंदी and English toggle buttons should exist");
  assert.ok(hindiMatch.index < englishMatch.index, "हिंदी button should appear before English button");
  // aria-pressed and activeLanguage passed to StandardSolutionView
  assert.match(src, /aria-pressed=\{lang === "HINDI"\}/);
  assert.match(src, /aria-pressed=\{lang === "ENGLISH"\}/);
  assert.match(src, /activeLanguage=\{lang\}/);
  // Image remains rendered regardless of language
  assert.match(src, /\{q\.imageUrl && <img src=\{q\.imageUrl\}/);
});
