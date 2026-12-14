import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { DEFAULT_PRACTICE_LANGUAGE, readStoredPracticeLanguage } from "../src/lib/ai-chat/language";
import { computeNextTier, projectQuestionForLanguage } from "../src/lib/ai-chat/practice-engine/progression";
import { translateStandardStemToEnglish } from "../src/lib/ai-chat/practice-engine/bilingual-normalizer";
import type { RichBilingualQuestion } from "../src/lib/ai-chat/practice-engine/types";

test("Practice Mode defaults to Bilingual (hi) language, Mixed difficulty, and Mixed format", () => {
  assert.equal(DEFAULT_PRACTICE_LANGUAGE, "hi");
  assert.equal(readStoredPracticeLanguage(), "hi");

  const quizModeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/QuizMode.tsx"),
    "utf8"
  );
  assert.ok(quizModeSrc.includes('useState<QuizLevel>("Mixed")'));
  assert.ok(!quizModeSrc.includes('useState<QuizLevel>("Medium")'));
  assert.ok(quizModeSrc.includes('label: "Mixed (Auto Mix)"'));

  const quizRouteSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/ai-chat/quiz/route.ts"),
    "utf8"
  );
  assert.ok(quizRouteSrc.includes(': "Mixed"'));
  assert.ok(quizRouteSrc.includes("requireBilingual: language === \"hi\""));
});

test("Practice Question UI removes EN/Hindi toggle and always renders bilingual mode", () => {
  const quizModeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/QuizMode.tsx"),
    "utf8"
  );
  assert.ok(!quizModeSrc.includes('switchQuizLanguage("en")'));
  assert.ok(!quizModeSrc.includes('switchQuizLanguage("hi")'));
  assert.ok(quizModeSrc.includes('practiceLanguage="hi"'));
  assert.ok(quizModeSrc.includes('isHindiMode("hi")'));
});

test("Adaptive difficulty never increases on mere quiz opens or poor accuracy, and progresses on mastery", () => {
  // Merely opened another quiz without answering >= 3 questions -> hold Tier 1
  assert.equal(
    computeNextTier({ attemptsCount: 3, currentTier: 1, totalAnswered: 2, totalCorrect: 2 }),
    1
  );

  // Poor performance (< 45% accuracy) -> step down from Tier 3 to Tier 2
  assert.equal(
    computeNextTier({ attemptsCount: 2, currentTier: 3, totalAnswered: 10, totalCorrect: 3 }),
    2
  );

  // Moderate accuracy (55%) -> hold Tier 2
  assert.equal(
    computeNextTier({ attemptsCount: 2, currentTier: 2, totalAnswered: 10, totalCorrect: 5 }),
    2
  );

  // Strong mastery (80%) -> step up Tier 1 -> 2, and Tier 2 -> 3
  assert.equal(
    computeNextTier({ attemptsCount: 1, currentTier: 1, totalAnswered: 5, totalCorrect: 4 }),
    2
  );
  assert.equal(
    computeNextTier({ attemptsCount: 2, currentTier: 2, totalAnswered: 10, totalCorrect: 8 }),
    3
  );

  // High mastery (>= 85% with >= 2 attempts & >= 8 answered) -> reach Tier 4
  assert.equal(
    computeNextTier({ attemptsCount: 2, currentTier: 3, totalAnswered: 10, totalCorrect: 9 }),
    4
  );
});

test("Question Bank language projection preserves independent EN and HI versions under same canonicalId", () => {
  const canonical: RichBilingualQuestion = {
    id: "canon-1",
    canonicalId: "canon-1",
    subject: "Biology",
    chapter: "The Living World",
    topic: "Metabolism",
    text: "Metabolism is a defining characteristic of living organisms.",
    textEn: "Metabolism is a defining characteristic of living organisms.",
    textHi: "चयापचय सजीवों का एक परिभाषित गुण है।",
    options: ["True", "False", "Only in plants", "Only in animals"],
    optionsEn: ["True", "False", "Only in plants", "Only in animals"],
    optionsHi: ["सत्य", "असत्य", "केवल पौधों में", "केवल जंतुओं में"],
    correctIndex: 0,
    explanation: "All living organisms exhibit metabolism.",
    solutionEn: "All living organisms exhibit metabolism.",
    solutionHi: "सभी सजीव चयापचय दर्शाते हैं।",
    questionType: "single_correct",
  };

  const enOnly = projectQuestionForLanguage(canonical, "en");
  assert.equal(enOnly.canonicalId, "canon-1");
  assert.equal(enOnly.textEn, canonical.textEn);
  assert.equal(enOnly.textHi, undefined);
  assert.equal(enOnly.optionsHi, undefined);

  const bilingual = projectQuestionForLanguage(canonical, "hi");
  assert.equal(bilingual.canonicalId, "canon-1");
  assert.equal(bilingual.textEn, canonical.textEn);
  assert.equal(bilingual.textHi, canonical.textHi);
  assert.deepEqual(bilingual.optionsEn, canonical.optionsEn);
  assert.deepEqual(bilingual.optionsHi, canonical.optionsHi);
});

test("Standard Hindi structural stems map deterministically to English and BilingualQuestionView handles missing textEn safely", () => {
  assert.equal(
    translateStandardStemToEnglish("निम्नलिखित कथनों पर विचार करें:"),
    "Consider the following statements:"
  );
  assert.equal(
    translateStandardStemToEnglish("स्तंभ I और स्तंभ II का मिलान करें:"),
    "Match Column I with Column II:"
  );
  assert.equal(
    translateStandardStemToEnglish("अर्धसूत्री विभाजन के बारे में सही कथन चुनिए:"),
    null
  );

  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/BilingualQuestionView.tsx"),
    "utf8"
  );
  assert.ok(viewSrc.includes("rawIsHindiOnly"));
  assert.ok(viewSrc.includes("English statement pending for this legacy question"));

  const progSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ai-chat/practice-engine/progression.ts"),
    "utf8"
  );
  assert.ok(progSrc.includes("enrichMissingEnglishStatements"));
});
