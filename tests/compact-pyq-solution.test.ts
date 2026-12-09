import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseStandardSolution,
  toCompactSolution,
} from "../src/lib/solutions/standard-solution";
import { validateAcademicSolution } from "../src/lib/questions/academic-solution-validator";

test("toCompactSolution handles factual Biology MCQ without generic filler or fabricated NCERT", () => {
  const raw = [
    "### 1. Correct Answer",
    "**Correct Answer: Option (D)**",
    "",
    "### 3. Step-by-Step Solution",
    "A genus comprises closely related species and is a taxonomic category in biological classification.",
    "NCERT: Class 11 Biology — The Living World",
    "",
    "### 4. Final Answer",
    "**Final Answer: A group of closely related species — Option (D)**",
  ].join("\n");

  const parsed = parseStandardSolution(raw, {
    correctOptionKey: "D",
    options: {
      A: "A single species",
      B: "Unrelated families",
      C: "A group of classes",
      D: "A group of closely related species",
    },
    subject: "Biology",
    lang: "EN",
  });

  const compact = toCompactSolution(parsed, {
    correctOptionKey: "D",
    options: {
      A: "A single species",
      B: "Unrelated families",
      C: "A group of classes",
      D: "A group of closely related species",
    },
    lang: "EN",
  });

  assert.equal(compact.correctOptionKey, "D");
  assert.equal(compact.answerText, "A group of closely related species");
  assert.match(compact.explanation, /genus comprises closely related species/i);
  assert.doesNotMatch(compact.explanation, /Final Answer/i);
  assert.doesNotMatch(compact.explanation, /Based on core NCERT concepts/i);
  assert.equal(compact.reference, "Class 11 Biology — The Living World");
});

test("toCompactSolution does not fabricate NCERT reference when absent", () => {
  const parsed = parseStandardSolution("Velocity is the derivative of displacement: $v = \\frac{dx}{dt}$.", {
    correctOptionKey: "B",
    subject: "Physics",
    lang: "EN",
  });
  const compact = toCompactSolution(parsed, {
    correctOptionKey: "B",
    options: { A: "Acceleration", B: "Velocity", C: "Force", D: "Momentum" },
    lang: "EN",
  });

  assert.equal(compact.reference, undefined);
  assert.doesNotMatch(compact.explanation, /Governing theoretical principle/i);
});

test("toCompactSolution preserves numerical formulas and calculations", () => {
  const raw = "Using $F = ma$:\n$a = \\frac{F}{m} = \\frac{20}{4} = 5\\text{ m/s}^2$.";
  const parsed = parseStandardSolution(raw, {
    correctOptionKey: "C",
    subject: "Physics",
    lang: "EN",
  });
  const compact = toCompactSolution(parsed, {
    correctOptionKey: "C",
    options: { A: "2 m/s²", B: "4 m/s²", C: "5 m/s²", D: "10 m/s²" },
    lang: "EN",
  });

  assert.equal(compact.correctOptionKey, "C");
  assert.equal(compact.answerText, "5 m/s²");
  assert.match(compact.explanation, /\$F = ma\$/);
  assert.match(compact.explanation, /5\\text\{ m\/s\}\^2/);
});

test("toCompactSolution handles Assertion-Reason and Hindi solutions cleanly", () => {
  const rawHi = "अभिकथन (A) सही है क्योंकि एन्जाइम अभिक्रिया की सक्रियण ऊर्जा कम करते हैं, और कारण (R) सही व्याख्या है।";
  const parsed = parseStandardSolution(rawHi, {
    correctOptionKey: "A",
    subject: "Biology",
    lang: "HI",
  });
  const compact = toCompactSolution(parsed, {
    correctOptionKey: "A",
    options: { A: "A और R दोनों सही हैं और R, A की सही व्याख्या है" },
    lang: "HI",
  });

  assert.equal(compact.correctOptionKey, "A");
  assert.match(compact.explanation, /सक्रियण ऊर्जा/);
  assert.doesNotMatch(compact.explanation, /मुख्य सैद्धांतिक नियम/);
});

test("parseStandardSolution supports compact JSON schema and diagram imageUrl", () => {
  const json = JSON.stringify({
    correctAnswer: "D",
    answerText: "Mitochondria",
    explanation: "Cristae are infoldings of the inner mitochondrial membrane.",
    reference: "Class 11 Biology — Cell: The Unit of Life",
    imageUrl: "https://example.com/diagram.png",
  });

  const parsed = parseStandardSolution(json);
  const compact = toCompactSolution(parsed);

  assert.equal(compact.correctOptionKey, "D");
  assert.equal(compact.answerText, "Mitochondria");
  assert.equal(compact.explanation, "Cristae are infoldings of the inner mitochondrial membrane.");
  assert.equal(compact.reference, "Class 11 Biology — Cell: The Unit of Life");
  assert.equal(compact.imageUrl, "https://example.com/diagram.png");
});

test("validateAcademicSolution does not inject generic filler", () => {
  const out = validateAcademicSolution({
    subject: "Chemistry",
    statementEn: "What is the hybridization of methane?",
    optionsEn: { A: "sp", B: "sp2", C: "sp3", D: "dsp2" },
    correctAnswer: "C",
    solutionEn: "Carbon forms four sigma bonds with hydrogen, giving $sp^3$ hybridization.",
    solutionHi: "कार्बन हाइड्रोजन के साथ चार सिग्मा बंध बनाता है, जिससे $sp^3$ संकरण होता है।",
    recommendedAnswer: "C",
  });

  assert.doesNotMatch(out.solutionEn, /Core theoretical principle/i);
  assert.doesNotMatch(out.solutionEn, /Final Answer:/i);
  assert.doesNotMatch(out.solutionHi, /मुख्य सैद्धांतिक नियम/);
});

test("StandardSolutionView and print CSS implement single compact box without speech/verified clutter", () => {
  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/solutions/StandardSolutionView.tsx"),
    "utf8"
  );
  assert.match(viewSrc, /pyq-solution-box/);
  assert.match(viewSrc, /print:break-inside-avoid/);
  assert.doesNotMatch(viewSrc, /SolutionSpeechPlayer/);
  assert.doesNotMatch(viewSrc, /Verified Derivation/);
  assert.doesNotMatch(viewSrc, /2\. Concept Used/);
  assert.doesNotMatch(viewSrc, /4\. Final Answer/);

  const cssSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/globals.css"),
    "utf8"
  );
  assert.match(cssSrc, /@media print/);
  assert.match(cssSrc, /\.pyq-solution-box/);
  assert.match(cssSrc, /\.pyq-question-card/);
});
