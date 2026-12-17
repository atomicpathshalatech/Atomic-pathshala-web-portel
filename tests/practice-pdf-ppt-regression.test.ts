import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  FONT_ENGLISH,
  FONT_HINDI,
  containsDevanagari,
  fontForText,
  parseQuestionBlocks,
} from "../src/lib/questions/question-layout";
import {
  buildDeckPlan,
  buildSlidePlan,
  DEFAULT_PPT_SETTINGS,
  validateSlidesBeforeExport,
  type CustomPageItem,
} from "../src/lib/questions/question-ppt-plan";
import type { PptQuestionItem } from "../src/app/api/team/questions/export-ppt/lookup/route";

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function makeSampleQuestion(overrides: Partial<PptQuestionItem> = {}): PptQuestionItem {
  return {
    id: overrides.id ?? "q_1",
    questionCode: "AP-TEST-01",
    subject: "CHEMISTRY",
    chapter: "Chemical Kinetics",
    topic: "Order of Reaction",
    type: "MCQ_SINGLE",
    difficulty: "MEDIUM",
    sourceLabel: "NEET PYQ – 2023",
    imageUrl: null,
    camDrawData: null,
    english: {
      statement: "Consider the following statements about zero-order reactions:\n(a) Rate is independent of concentration.",
      options: { A: "Only (a)", B: "Only (b)", C: "Both (a) and (b)", D: "Neither (a) nor (b)" },
      correctOptionIds: ["A"],
    },
    hindi: {
      statement: "शून्य क्रम अभिक्रियाओं के बारे में निम्नलिखित कथनों पर विचार करें:\n(a) दर सांद्रता पर निर्भर नहीं करती है।",
      options: { A: "केवल (a)", B: "केवल (b)", C: "(a) और (b) दोनों", D: "न तो (a) और न ही (b)" },
      correctOptionIds: ["A"],
    },
    warnings: [],
    ...overrides,
  };
}

test("Bundled Kokila and Times New Roman fonts exist in public/fonts", () => {
  for (const f of ["kokila.ttf", "kokilab.ttf", "times.ttf", "timesbd.ttf"]) {
    assert.ok(fs.existsSync(path.join(ROOT, "public", "fonts", f)), `Missing ${f}`);
  }
});

test("Font selection strictly enforces Kokila for Hindi and Times New Roman for English", () => {
  assert.equal(containsDevanagari("शून्य क्रम अभिक्रिया"), true);
  assert.equal(containsDevanagari("Zero order reaction"), false);
  assert.equal(fontForText("शून्य क्रम अभिक्रिया"), FONT_HINDI);
  assert.equal(fontForText("Zero order reaction"), FONT_ENGLISH);
});

test("parseQuestionBlocks parses Markdown pipe tables and Match-the-Column HTML tables", () => {
  const md = [
    "For the reaction $A + B \\rightarrow C$, the data are:",
    "| Exp | $[A]_0$ | $[B]_0$ | Initial Rate |",
    "| :--- | :--- | :--- | :--- |",
    "| 1 | 0.1 | 0.1 | $2 \\times 10^{-3}$ |",
    "| 2 | 0.2 | 0.1 | $4 \\times 10^{-3}$ |",
    "Find the rate law.",
  ].join("\n");

  const blocks = parseQuestionBlocks(md);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0]?.type, "text");
  assert.equal(blocks[1]?.type, "table");
  if (blocks[1]?.type === "table") {
    assert.equal(blocks[1].headers.length, 4);
    assert.equal(blocks[1].rows.length, 2);
  }
  assert.equal(blocks[2]?.type, "text");

  const matchHtml = `Match Column I with Column II:<table><tr><th>Column I</th><th>Column II</th></tr><tr><td>A. Zero order</td><td>1. $t_{1/2} \\propto [R]_0$</td></tr><tr><td>B. First order</td><td>2. $t_{1/2}$ independent of $[R]_0$</td></tr></table>`;
  const mBlocks = parseQuestionBlocks(matchHtml);
  assert.equal(mBlocks.length, 2);
  assert.equal(mBlocks[1]?.type, "table");
  if (mBlocks[1]?.type === "table") {
    assert.equal(mBlocks[1].isMatchColumn, true);
    assert.equal(mBlocks[1].rows.length, 2);
  }
});

test("buildSlidePlan never splits statements and options across slides and detects single-language questions", () => {
  const longBilingual = makeSampleQuestion({
    id: "q_long",
    english: {
      statement: "Long statement ".repeat(60),
      options: { A: "Long option A ".repeat(8), B: "Long option B ".repeat(8), C: "Option C", D: "Option D" },
      correctOptionIds: ["A"],
    },
    hindi: {
      statement: "लंबा कथन ".repeat(60),
      options: { A: "विकल्प A ".repeat(8), B: "विकल्प B ".repeat(8), C: "विकल्प C", D: "विकल्प D" },
      correctOptionIds: ["A"],
    },
  });

  const englishOnly = makeSampleQuestion({ id: "q_en", hindi: null });
  const hindiOnly = makeSampleQuestion({ id: "q_hi", english: null });

  const slides = buildSlidePlan([longBilingual, englishOnly, hindiOnly], {
    ...DEFAULT_PPT_SETTINGS,
    language: "BILINGUAL",
    splitLongQuestions: true,
  });

  assert.equal(slides.length, 3);
  assert.ok(slides.every((s) => s.kind === "FULL" && !s.isSplit));
  assert.equal(slides[0]?.headerTitle, "Question No. 01");
  assert.equal(slides[0]?.effectiveLanguage, "BILINGUAL");
  assert.equal(slides[1]?.headerTitle, "Question No. 02");
  assert.equal(slides[1]?.effectiveLanguage, "ENGLISH");
  assert.equal(slides[2]?.headerTitle, "Question No. 03");
  assert.equal(slides[2]?.effectiveLanguage, "HINDI");

  const validation = validateSlidesBeforeExport(slides);
  assert.equal(validation.valid, true);
});

test("PPTX and PDF renderers enforce header layout, fonts, and indivisible pagination", () => {
  const pptRender = readSrc("src/lib/questions/ppt-render.ts");
  assert.ok(pptRender.includes("FONT_ENGLISH"));
  assert.ok(pptRender.includes("FONT_HINDI"));
  assert.equal(pptRender.includes("Nirmala UI"), false);
  assert.equal(pptRender.includes("Calibri"), false);

  const pdfRender = readSrc("src/lib/questions/practice-pdf-render.ts");
  assert.ok(pdfRender.includes("font-family: 'Times New Roman'"));
  assert.ok(pdfRender.includes("font-family: 'Kokila'"));
  assert.ok(pdfRender.includes("ppt-bilingual"));
  assert.ok(pdfRender.includes("size: ${SLIDE_WIDTH_IN}in ${SLIDE_HEIGHT_IN}in"));
  assert.equal(pdfRender.includes("A4 portrait"), false);
});

test("buildDeckPlan orders Front, Second, 40 Questions, 3 Last Pages, and multi-page Answer Key at the very end", () => {
  const qs = Array.from({ length: 40 }, (_, i) =>
    makeSampleQuestion({
      id: `q_${i + 1}`,
      questionCode: `DB-${100 + i}`,
      english: {
        statement: `Question ${i + 1}`,
        options: { A: "Opt A", B: "Opt B", C: "Opt C", D: "Opt D" },
        correctOptionIds: [i === 39 ? "" : (["A", "B", "C", "D"][i % 4] as string)],
      },
    })
  );

  const customPages: CustomPageItem[] = [
    { id: "c1", placement: "FRONT", enabled: true, title: "Cover" },
    { id: "c2", placement: "SECOND", enabled: true, title: "Instructions" },
    { id: "c3", placement: "LAST", enabled: true, title: "Formula Sheet 1" },
    { id: "c4", placement: "LAST", enabled: true, title: "Formula Sheet 2" },
    { id: "c5", placement: "LAST", enabled: true, title: "Notes 3" },
    { id: "c6", placement: "LAST", enabled: false, title: "Disabled Page" },
  ];

  const deck = buildDeckPlan(qs, DEFAULT_PPT_SETTINGS, customPages);
  // 1 Front + 1 Second + 40 Questions + 3 Last + 2 Answer Key (24 + 16) = 47
  assert.equal(deck.length, 47);
  assert.equal(deck[0]?.kind, "CUSTOM");
  assert.equal(deck[1]?.kind, "CUSTOM");
  assert.equal(deck[2]?.kind, "QUESTION");
  assert.equal(deck[41]?.kind, "QUESTION");
  assert.equal(deck[42]?.kind, "CUSTOM");
  assert.equal(deck[44]?.kind, "CUSTOM");
  assert.equal(deck[45]?.kind, "ANSWER_KEY");
  assert.equal(deck[46]?.kind, "ANSWER_KEY");

  if (deck[46]?.kind === "ANSWER_KEY") {
    const lastEntry = deck[46].entries[deck[46].entries.length - 1];
    assert.equal(lastEntry?.displayNo, "40");
    assert.equal(lastEntry?.verified, false);
    assert.equal(lastEntry?.correctAnswer, "REVIEW");
  }
});
