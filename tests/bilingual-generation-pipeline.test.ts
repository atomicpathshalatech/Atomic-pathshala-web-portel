import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  PROMPT_VERSION,
  buildAdvancedPracticePrompt,
} from "../src/lib/ai-chat/practice-engine/prompt-builder";
import {
  inspectMissingBilingualFields,
  validateRichQuestion,
} from "../src/lib/ai-chat/practice-engine/validator";
import { repairBilingualQuestion } from "../src/lib/ai-chat/practice-engine/bilingual-repair";
import { bilingualMetrics } from "../src/lib/ai-chat/practice-engine/bilingual-metrics";
import type { RichBilingualQuestion } from "../src/lib/ai-chat/practice-engine/types";

function makeValidMcq(): RichBilingualQuestion {
  return {
    id: "q-mcq-1",
    subject: "Biology",
    chapter: "The Living World",
    topic: "Taxonomic Categories",
    questionType: "single_correct",
    difficulty: "Medium",
    difficultyTier: 2,
    textEn: "Which taxonomic category lies immediately above Genus in plant classification?",
    textHi: "पादप वर्गीकरण में वंश (Genus) के ठीक ऊपर कौन-सी वर्गिकी संवर्ग आती है?",
    options: ["Family", "Order", "Class", "Species"],
    optionsEn: ["Family", "Order", "Class", "Species"],
    optionsHi: ["कुल (Family)", "गण (Order)", "वर्ग (Class)", "जाति (Species)"],
    correctIndex: 0,
    solutionEn: "In the taxonomic hierarchy, Family lies immediately above Genus.",
    solutionHi: "वर्गिकी पदानुक्रम में कुल (Family) वंश के ठीक ऊपर स्थित होता है।",
  };
}

test("Master Prompt v3.0 enforces strict bilingual contract across formats", () => {
  assert.equal(PROMPT_VERSION, "v3.0-strict-bilingual-contract");
  const prompt = buildAdvancedPracticePrompt({
    subject: "Biology",
    topic: "Fungi",
    count: 5,
    level: "Mixed",
    targetTier: 2,
    format: "mixed",
    context: {
      ncertExcerpts: [
        { documentName: "NCERT Class 11 Biology", pageNumber: 22, excerpt: "Kingdom Fungi" },
      ],
      pyqConcepts: [],
      existingConcepts: [],
    },
    seenConcepts: [],
  });

  for (const token of [
    "textEn",
    "textHi",
    "optionsEn",
    "optionsHi",
    "assertionEn",
    "assertionHi",
    "reasonEn",
    "reasonHi",
    "statementsBilingual",
    "columnIBilingual",
    "columnIIBilingual",
    "passageEn",
    "passageHi",
    "solutionEn",
    "solutionHi",
  ]) {
    assert.ok(prompt.includes(token), `Master prompt must reference ${token}`);
  }
});

test("Validator accepts complete bilingual MCQ, Assertion-Reason, Statement-Based, and Match-the-Following", () => {
  const mcq = makeValidMcq();
  assert.deepEqual(inspectMissingBilingualFields(mcq), []);
  assert.equal(validateRichQuestion(mcq, { requireBilingual: true }).valid, true);

  const ar: RichBilingualQuestion = {
    ...makeValidMcq(),
    id: "q-ar-1",
    questionType: "assertion_reason",
    assertionEn: "Metabolism is a defining feature of all living organisms.",
    assertionHi: "चयापचय सभी जीवित जीवों का एक परिभाषित लक्षण है।",
    reasonEn: "Isolated metabolic reactions in vitro are living things.",
    reasonHi: "इन विट्रो में पृथक चयापचय अभिक्रियाएँ जीवित वस्तुएँ हैं।",
    optionsEn: [
      "Both A and R are true and R is the correct explanation of A",
      "Both A and R are true but R is not the correct explanation of A",
      "A is true but R is false",
      "Both A and R are false",
    ],
    optionsHi: [
      "A और R दोनों सत्य हैं और R, A की सही व्याख्या है",
      "A और R दोनों सत्य हैं लेकिन R, A की सही व्याख्या नहीं है",
      "A सत्य है लेकिन R असत्य है",
      "A और R दोनों असत्य हैं",
    ],
    correctIndex: 2,
  };
  assert.deepEqual(inspectMissingBilingualFields(ar), []);
  assert.equal(validateRichQuestion(ar, { requireBilingual: true }).valid, true);

  const stmt: RichBilingualQuestion = {
    ...makeValidMcq(),
    id: "q-stmt-1",
    questionType: "statement_based",
    statementsBilingual: [
      {
        label: "Statement I",
        en: "The mass of one carbon-12 atom is exactly 12 u.",
        hi: "एक कार्बन-12 परमाणु का द्रव्यमान ठीक 12 u होता है।",
      },
      {
        label: "Statement II",
        en: "1 mole of carbon-12 atoms weighs 12 g.",
        hi: "1 मोल कार्बन-12 परमाणुओं का भार 12 g होता है।",
      },
    ],
  };
  assert.deepEqual(inspectMissingBilingualFields(stmt), []);
  assert.equal(validateRichQuestion(stmt, { requireBilingual: true }).valid, true);

  const match: RichBilingualQuestion = {
    ...makeValidMcq(),
    id: "q-match-1",
    questionType: "match_2_column",
    columnI: ["A. Rhizopus", "B. Penicillium"],
    columnII: ["1. Phycomycetes", "2. Ascomycetes"],
    columnIBilingual: [
      { label: "A", en: "Rhizopus", hi: "राइजोपस" },
      { label: "B", en: "Penicillium", hi: "पेनिसिलियम" },
    ],
    columnIIBilingual: [
      { label: "1", en: "Phycomycetes", hi: "फाइकोमाइसीटीज" },
      { label: "2", en: "Ascomycetes", hi: "एस्कोमाइसीटीज" },
    ],
  };
  assert.deepEqual(inspectMissingBilingualFields(match), []);
  assert.equal(validateRichQuestion(match, { requireBilingual: true }).valid, true);
});

test("Validator rejects missing English, missing Hindi, Devanagari in textEn, and incomplete Match/AR fields", () => {
  const missingEn: RichBilingualQuestion = {
    ...makeValidMcq(),
    textEn: "",
  };
  assert.ok(inspectMissingBilingualFields(missingEn).includes("textEn"));
  assert.equal(validateRichQuestion(missingEn, { requireBilingual: true }).valid, false);

  const devanagariInEn: RichBilingualQuestion = {
    ...makeValidMcq(),
    textEn: "एक कार्बन परमाणु का द्रव्यमान 12 u होता है।",
  };
  assert.ok(inspectMissingBilingualFields(devanagariInEn).includes("textEn"));
  assert.equal(validateRichQuestion(devanagariInEn, { requireBilingual: true }).valid, false);

  const missingHiOpts: RichBilingualQuestion = {
    ...makeValidMcq(),
    optionsHi: ["कुल", "गण"],
  };
  assert.ok(inspectMissingBilingualFields(missingHiOpts).includes("optionsHi"));
  assert.equal(validateRichQuestion(missingHiOpts, { requireBilingual: true }).valid, false);

  const incompleteMatch: RichBilingualQuestion = {
    ...makeValidMcq(),
    questionType: "match_2_column",
    columnIBilingual: [{ label: "A", en: "Rhizopus", hi: "" }],
    columnIIBilingual: [{ label: "1", en: "Phycomycetes", hi: "फाइकोमाइसीटीज" }],
  };
  assert.ok(inspectMissingBilingualFields(incompleteMatch).includes("matchColumnsBilingual"));
  assert.equal(validateRichQuestion(incompleteMatch, { requireBilingual: true }).valid, false);
});

test("repairBilingualQuestion completes missing English stem/solution and updates metrics", async () => {
  bilingualMetrics.resetForTests();

  const broken: RichBilingualQuestion = {
    ...makeValidMcq(),
    textEn: "",
    solutionEn: "",
  };

  const outcome = await repairBilingualQuestion(broken, {
    customTranslator: async () =>
      JSON.stringify({
        textEn: "Which taxonomic category lies immediately above Genus in plant classification?",
        solutionEn: "Family lies immediately above Genus in the taxonomic hierarchy.",
      }),
  });

  assert.equal(outcome.usedRepairCall, true);
  assert.equal(outcome.repaired, true);
  assert.deepEqual(outcome.missingFields, []);
  assert.ok(outcome.question.textEn.includes("taxonomic category"));
  assert.ok((outcome.question.solutionEn || "").includes("Family lies immediately"));

  const summary = bilingualMetrics.getSummary();
  assert.equal(summary.totalEvaluated, 1);
  assert.equal(summary.missingTextEn, 1);
  assert.equal(summary.repairAttempted, 1);
  assert.equal(summary.repairSucceeded, 1);
});

test("repairBilingualQuestion rejects malformed/incomplete repair without silently passing", async () => {
  bilingualMetrics.resetForTests();

  const broken: RichBilingualQuestion = {
    ...makeValidMcq(),
    textEn: "",
  };

  const invalidJson = await repairBilingualQuestion(broken, {
    customTranslator: async () => "not-json-response",
  });
  assert.equal(invalidJson.usedRepairCall, true);
  assert.equal(invalidJson.repaired, false);
  assert.ok(invalidJson.missingFields.includes("textEn"));

  const stillIncomplete = await repairBilingualQuestion(broken, {
    customTranslator: async () => JSON.stringify({ textEn: "अभी भी हिंदी में" }),
  });
  assert.equal(stillIncomplete.usedRepairCall, true);
  assert.equal(stillIncomplete.repaired, false);
  assert.ok(stillIncomplete.missingFields.includes("textEn"));
});

test("BilingualQuestionView, quiz route, and ai-health route wire bilingual contract end-to-end", () => {
  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/BilingualQuestionView.tsx"),
    "utf8"
  );
  assert.ok(viewSrc.includes("columnIBilingual"));
  assert.ok(viewSrc.includes("columnIIBilingual"));
  assert.ok(viewSrc.includes("passageEn"));
  assert.ok(viewSrc.includes("passageHi"));
  assert.ok(viewSrc.includes("grid-cols-1"));
  assert.ok(viewSrc.includes("sm:grid-cols-2"));

  const quizSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/ai-chat/quiz/route.ts"),
    "utf8"
  );
  assert.ok(quizSrc.includes("repairBilingualQuestion"));
  assert.ok(quizSrc.includes("isCompleteBilingual"));

  const healthSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/ai-health/route.ts"),
    "utf8"
  );
  assert.ok(healthSrc.includes("bilingualObservability"));
});
