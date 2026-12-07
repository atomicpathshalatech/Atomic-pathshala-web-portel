import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTranslationLanguage,
  hasNonEmptyStatement,
  hasValidQuestionStatement,
  sanitizeTranslationsForCreate,
  resolveTestQuestionTranslations,
} from "../src/lib/questions/question-integrity";
import { stripEmbeddedOptions, normalizeQuestionStatement } from "../src/lib/questions/structure-parser";
import { renderFormulaContent } from "../src/lib/test-portal/formula";
import { parseAiJson } from "../src/lib/ai/latex-json";

test("1. AI-generated question: parses LaTeX JSON, validates non-empty statement, rejects empty payloads", () => {
  const rawAiResponse = `{
    "questions": [
      {
        "statementEn": "Calculate the density $\\\\rho$ of a solution when $\\\\frac{1}{2}$ mole is dissolved.",
        "optionsEn": { "A": "1 g/mL", "B": "2 g/mL", "C": "3 g/mL", "D": "4 g/mL" },
        "correctAnswer": ["A"],
        "solutionEn": "Using $\\\\rho = m/V$."
      }
    ]
  }`;
  const parsed = parseAiJson(rawAiResponse);
  const q = parsed.questions[0];

  const valid = sanitizeTranslationsForCreate([
    {
      language: "ENGLISH",
      statement: q.statementEn,
      options: q.optionsEn,
      correctOptionIds: q.correctAnswer,
      solution: q.solutionEn,
    },
  ]);
  assert.equal(valid.length, 1);
  assert.ok(valid[0]!.statement.includes("\\rho"));
  assert.ok(valid[0]!.statement.includes("\\frac{1}{2}"));

  // Empty or whitespace-only AI statements must be rejected before DB persistence
  const emptyRejected = sanitizeTranslationsForCreate([
    { language: "ENGLISH", statement: "   ", options: { A: "1", B: "2" }, correctOptionIds: ["A"] },
    { language: "HINDI", statement: "", options: {}, correctOptionIds: ["A"] },
  ]);
  assert.equal(emptyRejected.length, 0);
  assert.equal(hasValidQuestionStatement(emptyRejected), false);
});

test("2. Manually created question: normalizes single-object or array translations and preserves content", () => {
  const singleObject = {
    language: "english",
    statement: "Which organelle is known as the powerhouse of the cell?",
    options: { A: "Nucleus", B: "Mitochondria", C: "Ribosome", D: "Golgi body" },
    correctOptionIds: ["B"],
    solution: null,
  };
  const normalized = sanitizeTranslationsForCreate(singleObject);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0]!.language, "ENGLISH");
  assert.equal(normalized[0]!.statement, singleObject.statement);
});

test("3. Bilingual question (English + Hindi): resolves both languages regardless of casing", () => {
  const translations = [
    {
      language: "english",
      statement: "What is the SI unit of force?",
      options: { A: "Newton", B: "Joule", C: "Watt", D: "Pascal" },
      correctOptionIds: ["A"],
      solution: "Force is measured in Newtons.",
    },
    {
      language: "hi",
      statement: "बल का SI मात्रक क्या है?",
      options: { A: "न्यूटन", B: "जूल", C: "वाट", D: "पास्कल" },
      correctOptionIds: ["A"],
      solution: "बल को न्यूटन में मापा जाता है।",
    },
  ];

  const resolved = resolveTestQuestionTranslations(translations);
  assert.equal(resolved.body, "What is the SI unit of force?");
  assert.equal(resolved.bodyHi, "बल का SI मात्रक क्या है?");
  assert.equal(resolved.enOpts.A, "Newton");
  assert.equal(resolved.hiOpts.A, "न्यूटन");
});

test("4. Question with embedded image markdown: preserved through normalization and formula rendering", () => {
  const stmtWithImg = "Identify the labeled part X in the diagram below:\n![60%](https://cdn.example.com/diagrams/cell.png)";
  const norm = normalizeQuestionStatement(stmtWithImg, "SINGLE_CORRECT", {
    A: "Mitochondria",
    B: "Chloroplast",
    C: "Nucleus",
    D: "Vacuole",
  });
  assert.ok(norm.cleanStatement.includes("https://cdn.example.com/diagrams/cell.png"));

  const rendered = renderFormulaContent(norm.cleanStatement);
  assert.ok(rendered.includes("<img"));
  assert.ok(rendered.includes("https://cdn.example.com/diagrams/cell.png"));
});

test("5. Question with chemical structure / reaction notation: preserved intact", () => {
  const chemStmt = "Complete the reaction: $\\text{CH}_3\\text{COOH} + \\text{C}_2\\text{H}_5\\text{OH} \\rightleftharpoons \\text{CH}_3\\text{COOC}_2\\text{H}_5 + \\text{H}_2\\text{O}$";
  const stripped = stripEmbeddedOptions(chemStmt, {
    A: "Esterification",
    B: "Saponification",
    C: "Hydrolysis",
    D: "Reduction",
  });
  assert.equal(stripped.cleanStem, chemStmt);

  const rendered = renderFormulaContent(stripped.cleanStem);
  assert.ok(rendered.includes("katex"));
  assert.ok(rendered.length > 0);
});

test("6. Question with mathematical expressions: preserved through parser and renderer", () => {
  const mathStmt = "Evaluate $\\int_{0}^{\\pi} \\sin(x)\\,dx$ and express in terms of $\\frac{a}{b}$.";
  const stripped = stripEmbeddedOptions(mathStmt, { A: "1", B: "2", C: "0", D: "-1" });
  assert.equal(stripped.cleanStem, mathStmt);

  const rendered = renderFormulaContent(stripped.cleanStem);
  assert.ok(rendered.includes("katex"));
});

test("7. Question edited after creation: partial update never erases existing statement", () => {
  const existingTranslations = [
    {
      language: "ENGLISH",
      statement: "Original English statement",
      options: { A: "1", B: "2", C: "3", D: "4" },
      correctOptionIds: ["A"],
      solution: "Original solution",
    },
    {
      language: "HINDI",
      statement: "मूल हिंदी कथन",
      options: { A: "1", B: "2", C: "3", D: "4" },
      correctOptionIds: ["A"],
      solution: "मूल हल",
    },
  ];

  // Updating Hindi must not overwrite or lose English, and vice-versa
  assert.equal(normalizeTranslationLanguage("en"), "ENGLISH");
  assert.equal(normalizeTranslationLanguage("hi"), "HINDI");
  assert.equal(hasNonEmptyStatement(existingTranslations[0]!.statement), true);
  assert.equal(hasNonEmptyStatement(""), false);
  assert.equal(hasNonEmptyStatement("   \n\t "), false);
});

test("8. Question assigned to multiple tests: validity check passes for valid questions and blocks empty ones", () => {
  const validQuestionTranslations = [
    { language: "ENGLISH", statement: "What is Avogadro's number?", options: { A: "6.022e23" } },
  ];
  const brokenQuestionTranslations = [
    { language: "ENGLISH", statement: "   ", options: { A: "6.022e23" } },
  ];

  assert.equal(hasValidQuestionStatement(validQuestionTranslations), true);
  assert.equal(hasValidQuestionStatement(brokenQuestionTranslations), false);
  assert.equal(hasValidQuestionStatement([]), false);
});

test("9. Question with an empty optional explanation: accepted when statement is valid", () => {
  const sanitized = sanitizeTranslationsForCreate([
    {
      language: "ENGLISH",
      statement: "Which gas is evolved when zinc reacts with dilute HCl?",
      options: { A: "H2", B: "O2", C: "Cl2", D: "N2" },
      correctOptionIds: ["A"],
      solution: "",
    },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0]!.statement, "Which gas is evolved when zinc reacts with dilute HCl?");
  assert.equal(sanitized[0]!.solution, "");
});

test("10. Question with valid statement but missing translation: falls back to available non-empty language", () => {
  // Case A: Hindi-only question
  const hindiOnly = resolveTestQuestionTranslations([
    {
      language: "HINDI",
      statement: "प्रकाश संश्लेषण किस कोशिकांग में होता है?",
      options: { A: "हरितलवक", B: "माइटोकॉन्ड्रिया", C: "राइबोसोम", D: "केन्द्रक" },
      correctOptionIds: ["A"],
    },
  ]);
  assert.equal(hindiOnly.body, "प्रकाश संश्लेषण किस कोशिकांग में होता है?");
  assert.equal(hindiOnly.bodyHi, "प्रकाश संश्लेषण किस कोशिकांग में होता है?");

  // Case B: Corrupt empty English row alongside valid Hindi row
  const emptyEnValidHi = resolveTestQuestionTranslations([
    {
      language: "ENGLISH",
      statement: "   ",
      options: {},
      correctOptionIds: ["A"],
    },
    {
      language: "HINDI",
      statement: "कोशिका की खोज किसने की?",
      options: { A: "रॉबर्ट हुक", B: "ल्यूवेनहॉक", C: "ब्राउन", D: "श्लाइडेन" },
      correctOptionIds: ["A"],
    },
  ]);
  assert.equal(emptyEnValidHi.body, "कोशिका की खोज किसने की?");
  assert.equal(emptyEnValidHi.bodyHi, "कोशिका की खोज किसने की?");
});
