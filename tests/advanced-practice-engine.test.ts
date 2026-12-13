import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validateRichQuestion, calibrateDifficulty } from "@/lib/ai-chat/practice-engine/validator";
import {
  computeSemanticFingerprint,
  isSemanticDuplicate,
  jaccardSimilarity,
} from "@/lib/ai-chat/practice-engine/deduplicator";
import {
  computeNextTier,
  normalizeTopicKey,
  projectQuestionForLanguage,
  isEnglishOnlyMode,
} from "@/lib/ai-chat/practice-engine/progression";
import { buildAdvancedPracticePrompt } from "@/lib/ai-chat/practice-engine/prompt-builder";
import { retrieveTopicContext } from "@/lib/ai-chat/practice-engine/context-retriever";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";

function baseQuestion(overrides: Partial<RichBilingualQuestion> = {}): RichBilingualQuestion {
  return {
    id: "q1",
    subject: "Biology",
    chapter: "Cell Cycle and Cell Division",
    topic: "Meiosis I",
    questionType: "statement_based",
    text: "Consider the following statements regarding Pachytene stage of Prophase I:",
    textEn: "Consider the following statements regarding Pachytene stage of Prophase I:",
    textHi: "प्रोफ़ेज़ I के पैकीटीन चरण के संबंध में निम्नलिखित कथनों पर विचार कीजिए:",
    statements: [
      "Statement I: Bivalent chromosomes clearly appear as tetrads.",
      "Statement II: Crossing over is an enzyme-mediated process involving recombinase.",
    ],
    statementsBilingual: [
      { label: "I", en: "Bivalent chromosomes clearly appear as tetrads.", hi: "द्विसंयोजक गुणसूत्र स्पष्ट रूप से चतुष्क के रूप में दिखाई देते हैं।" },
      { label: "II", en: "Crossing over is an enzyme-mediated process involving recombinase.", hi: "जीन विनिमय रीकॉम्बिनेज एंजाइम द्वारा मध्यस्थ प्रक्रिया है।" },
    ],
    options: ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
    optionsEn: ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
    optionsHi: ["केवल I सही है", "केवल II सही है", "I और II दोनों सही हैं", "न तो I और न ही II सही है"],
    correctIndex: 2,
    explanation: "Both statements accurately describe pachytene in NCERT Class 11 Biology.",
    solutionEn: "During pachytene, tetrads become clearly visible and crossing over occurs via recombinase.",
    solutionHi: "पैकीटीन के दौरान चतुष्क स्पष्ट दिखाई देते हैं और रीकॉम्बिनेज द्वारा जीन विनिमय होता है।",
    ...overrides,
  };
}

test("1. Rejects missing statements when stem references statements", () => {
  const res = validateRichQuestion(
    baseQuestion({ statements: [], statementsBilingual: [] })
  );
  assert.equal(res.valid, false);
  assert.equal(res.incomplete, true);
  assert.ok(res.reasons.some((r) => r.toLowerCase().includes("statement")));
});

test("2. Rejects missing or empty options", () => {
  const res = validateRichQuestion(baseQuestion({ options: ["A", "B", ""] }));
  assert.equal(res.valid, false);
  assert.equal(res.incomplete, true);
});

test("3. Rejects duplicate options", () => {
  const res = validateRichQuestion(
    baseQuestion({ options: ["Same", "Same", "Other", "Fourth"] })
  );
  assert.equal(res.valid, false);
  assert.ok(res.reasons.some((r) => r.includes("Duplicate options")));
});

test("4. Rejects invalid answer keys and reconciles finalAnswer", () => {
  const invalid = validateRichQuestion(baseQuestion({ correctIndex: 5 }));
  assert.equal(invalid.valid, false);

  const reconciled = validateRichQuestion(
    baseQuestion({ correctIndex: 0, finalAnswer: "Option (C)" })
  );
  assert.equal(reconciled.question.correctIndex, 2);
});

test("5. Flags/rejects incomplete bilingual translations when required", () => {
  const res = validateRichQuestion(
    baseQuestion({ optionsHi: undefined, solutionHi: undefined }),
    { requireBilingual: true }
  );
  assert.equal(res.bilingualComplete, false);
  assert.equal(res.valid, false);
});

test("6. Prompt enforces non-fabrication when no verified PYQ exists in DB", () => {
  const prompt = buildAdvancedPracticePrompt({
    subject: "Biology",
    count: 5,
    topic: "Biological Classification",
    level: "Medium",
    targetTier: 2,
    context: {
      subject: "Biology",
      chapter: "Biological Classification",
      ncertExcerpts: [],
      pyqReferences: [],
      hasVerifiedPyq: false,
      matchedTopicNames: [],
    },
    seenConcepts: ["Five Kingdom Classification"],
  });
  assert.match(prompt, /NEVER fabricate an exam year/i);
  assert.match(prompt, /Five Kingdom Classification/);
});

test("7. Semantic deduplicator catches reordered options, number swaps, and paraphrases", () => {
  const q1 = baseQuestion({
    questionType: "numerical",
    textEn: "A body of mass 5 kg accelerates at 2 m/s^2. Find force.",
    statements: [],
    statementsBilingual: [],
    options: ["10 N", "5 N", "20 N", "2 N"],
  });
  const qReordered = baseQuestion({
    questionType: "numerical",
    textEn: "A body of mass 5 kg accelerates at 2 m/s^2. Find force.",
    statements: [],
    statementsBilingual: [],
    options: ["2 N", "20 N", "5 N", "10 N"],
  });
  const qNumberSwap = baseQuestion({
    questionType: "numerical",
    textEn: "A body of mass 8 kg accelerates at 3 m/s^2. Find force.",
    statements: [],
    statementsBilingual: [],
    options: ["24 N", "8 N", "11 N", "3 N"],
  });

  const fp1 = computeSemanticFingerprint(q1);
  assert.equal(fp1, computeSemanticFingerprint(qReordered));
  assert.equal(fp1, computeSemanticFingerprint(qNumberSwap));

  const dup = isSemanticDuplicate(qNumberSwap, [
    { text: q1.textEn!, options: q1.options, semanticFingerprint: fp1 },
  ]);
  assert.equal(dup.duplicate, true);
  assert.ok(jaccardSimilarity("Recombinase mediates crossing over in pachytene", "Crossing over in pachytene is mediated by recombinase") > 0.78);
});

test("8 & 9. Student progression & deduplication architecture supports per-student exclusion and cross-student sharing", () => {
  const dedupSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ai-chat/practice-engine/deduplicator.ts"),
    "utf8"
  );
  const progSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ai-chat/practice-engine/progression.ts"),
    "utf8"
  );
  assert.match(dedupSrc, /skipDuplicates:\s*true/);
  assert.match(progSrc, /id:\s*\{\s*notIn:\s*excludeList\s*\}/);
  assert.match(progSrc, /canonicalQuestionId:\s*\{\s*notIn:\s*excludeList\s*\}/);
  assert.match(progSrc, /canonicalId:\s*canonId/);
});

test("10. Progressive difficulty advances Tier 1 -> 2 -> 3 -> 4 based on attempts & accuracy", () => {
  assert.equal(computeNextTier({ attemptsCount: 0, currentTier: 1, totalAnswered: 0, totalCorrect: 0 }), 1);
  assert.equal(computeNextTier({ attemptsCount: 1, currentTier: 1, totalAnswered: 5, totalCorrect: 3 }), 2);
  assert.equal(computeNextTier({ attemptsCount: 2, currentTier: 2, totalAnswered: 10, totalCorrect: 7 }), 3);
  assert.equal(computeNextTier({ attemptsCount: 3, currentTier: 3, totalAnswered: 15, totalCorrect: 13 }), 4);
  assert.equal(computeNextTier({ attemptsCount: 3, currentTier: 3, totalAnswered: 15, totalCorrect: 4 }), 2);
  assert.equal(normalizeTopicKey("Biology", "Cell Cycle"), "biology::cell_cycle");
});

test("11. Difficulty calibration uses multi-dimensional complexity, not just text length", () => {
  const simple = calibrateDifficulty(baseQuestion({ questionType: "single_correct", statements: [], difficulty: "Easy" }));
  const complex = calibrateDifficulty(baseQuestion({ questionType: "multi_statement_combination", statements: ["1", "2", "3", "4"], difficulty: "Hard" }));
  assert.ok(complex.tier > simple.tier);
  assert.ok(complex.expectedTimeSec > simple.expectedTimeSec);
});

test("12. Invalid image references without imageUrl or detailed imageDescription are rejected", () => {
  const res = validateRichQuestion(
    baseQuestion({ questionType: "diagram_based", imageRequired: true, imageDescription: "short", imageUrl: "" })
  );
  assert.equal(res.valid, false);
  assert.equal(res.incomplete, true);
});

test("13 & 14. Solution rendering is consolidated into ConsolidatedSolutionCard and BilingualQuestionView", () => {
  const quizModeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/QuizMode.tsx"),
    "utf8"
  );
  const matches = quizModeSrc.match(/<ConsolidatedSolutionCard/g) ?? [];
  assert.equal(matches.length, 2); // Once in active instant feedback, once in review
  assert.doesNotMatch(quizModeSrc, /Instant Feedback 4-Part Solution Box/);
  assert.match(quizModeSrc, /<BilingualQuestionView/);
});

test("15. Migration SQL is additive and idempotent (IF NOT EXISTS)", () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), "prisma/migrations/20261213234500_advanced_practice_engine/migration.sql"),
    "utf8"
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "student_question_history"/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "student_topic_progress"/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "question_quality_metrics"/);
});

test("16. Real DB context retriever handles both existing NCERT/PYQ topics and empty topics safely", async () => {
  const bioCtx = await retrieveTopicContext({ subject: "Chemistry", topic: "Structure of Atom" });
  assert.equal(bioCtx.subject, "Chemistry");
  assert.ok(Array.isArray(bioCtx.ncertExcerpts));
  assert.ok(Array.isArray(bioCtx.pyqReferences));

  const emptyCtx = await retrieveTopicContext({ subject: "Biology", topic: "NonExistentTopicXYZ_999" });
  assert.equal(emptyCtx.ncertExcerpts.length, 0);
  assert.equal(emptyCtx.hasVerifiedPyq, false);
});

test("17. Language projection: English mode strips Hindi, Hindi mode keeps EN+HI with same canonicalId", () => {
  const q = baseQuestion({ canonicalId: "canon-123" });
  assert.equal(isEnglishOnlyMode("english"), true);
  assert.equal(isEnglishOnlyMode("hindi"), false);

  const enOnly = projectQuestionForLanguage(q, "english");
  assert.equal(enOnly.id, "canon-123");
  assert.equal(enOnly.textHi, undefined);
  assert.equal(enOnly.optionsHi, undefined);
  assert.equal(enOnly.solutionHi, undefined);

  const hiBilingual = projectQuestionForLanguage(q, "hindi");
  assert.equal(hiBilingual.id, "canon-123");
  assert.ok(hiBilingual.textEn && hiBilingual.textHi);
  assert.equal(hiBilingual.optionsHi?.length, 4);
  assert.ok(hiBilingual.solutionHi);
});

test("18. QuestionBank schema enforces unique (canonicalQuestionId, language) & transactional EN/HI save", () => {
  const schema = fs.readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");
  assert.match(schema, /@@unique\(\[canonicalQuestionId, language\]\)/);

  const progSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ai-chat/practice-engine/progression.ts"),
    "utf8"
  );
  assert.match(progSrc, /prisma\.\$transaction/);
  assert.match(progSrc, /language:\s*"en"/);
  assert.match(progSrc, /language:\s*"hi"/);
});

test("19. ConsolidatedSolutionCard renders separate English & Hindi solution boxes", () => {
  const cardSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/ConsolidatedSolutionCard.tsx"),
    "utf8"
  );
  assert.match(cardSrc, /data-testid="english-solution-box"/);
  assert.match(cardSrc, /data-testid="hindi-solution-box"/);
  assert.match(cardSrc, /md:grid-cols-2/);
});

test("20. Topic-wise Practice navigation goes directly to ?mode=topic without Board Hub flash", () => {
  const dashSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/(student)/dashboard/page.tsx"),
    "utf8"
  );
  assert.match(dashSrc, /href:\s*"\/practice\?mode=topic"/);

  const practicePageSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/(student)/practice/page.tsx"),
    "utf8"
  );
  assert.match(practicePageSrc, /!isTopicDirect/);
  assert.match(practicePageSrc, /initialMode=\{isTopicDirect \? "topic" : undefined\}/);
});
