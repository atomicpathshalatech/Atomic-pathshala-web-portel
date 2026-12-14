import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import {
  normalizePracticeLanguage,
  isHindiMode,
} from "@/lib/ai-chat/language";
import {
  persistValidatedQuestionsToBank,
  selectDbFirstQuestions,
  fetchQuestionsByCanonicalIds,
} from "@/lib/ai-chat/practice-engine/progression";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";

test("Section 1 & 3: Only English (en) and Hindi (hi) options exist; invalid languages rejected", () => {
  assert.equal(normalizePracticeLanguage("en"), "en");
  assert.equal(normalizePracticeLanguage("english"), "en");
  assert.equal(normalizePracticeLanguage("hi"), "hi");
  assert.equal(normalizePracticeLanguage("hindi"), "hi");
  assert.equal(normalizePracticeLanguage("hinglish"), null);
  assert.equal(normalizePracticeLanguage("both"), null);
  assert.equal(isHindiMode("hi"), true);
  assert.equal(isHindiMode("en"), false);

  const selectorSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/LanguageSelector.tsx"),
    "utf8"
  );
  assert.doesNotMatch(selectorSrc, /hinglish/i);

  const quizModeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ai-chat/QuizMode.tsx"),
    "utf8"
  );
  assert.doesNotMatch(quizModeSrc, /value:\s*"hinglish"/i);
  assert.match(quizModeSrc, /switchQuizLanguage/);
});

test("Tests A, B, D, E, F (Live DB): Transactional EN+HI storage, language-specific retrieval, switch, and missing HI guard", async () => {
  const uniqueTopic = `LangPipelineTest_${Date.now()}`;
  const canonId = `test-canon-${crypto.randomUUID()}`;
  const enOnlyCanonId = `test-enonly-${crypto.randomUUID()}`;

  const sample: RichBilingualQuestion = {
    id: canonId,
    canonicalId: canonId,
    subject: "Biology",
    chapter: uniqueTopic,
    topic: uniqueTopic,
    questionType: "statement_based",
    text: "Consider the following statements regarding Bryophytes:",
    textEn: "Consider the following statements regarding Bryophytes:",
    textHi: "ब्रायोफाइट्स के संबंध में निम्नलिखित कथनों पर विचार कीजिए:",
    statements: [
      "Statement I: Bryophytes are called amphibians of the plant kingdom.",
      "Statement II: Their main plant body is haploid.",
    ],
    statementsBilingual: [
      {
        label: "I",
        en: "Bryophytes are called amphibians of the plant kingdom.",
        hi: "ब्रायोफाइट्स को पादप जगत के उभयचर कहा जाता है।",
      },
      {
        label: "II",
        en: "Their main plant body is haploid.",
        hi: "इनका मुख्य पादप शरीर अगुणित (haploid) होता है।",
      },
    ],
    options: ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
    optionsEn: ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
    optionsHi: ["केवल I सही है", "केवल II सही है", "I और II दोनों सही हैं", "न तो I और न ही II सही है"],
    correctIndex: 2,
    explanation: "Bryophytes live in soil but depend on water for sexual reproduction, and their gametophyte is haploid.",
    explainQuestionEn: "Evaluates NCERT characteristics of Bryophytes.",
    explainQuestionHi: "ब्रायोफाइट्स की NCERT विशेषताओं का मूल्यांकन करता है।",
    conceptEn: "Plant Kingdom · Bryophytes",
    conceptHi: "पादप जगत · ब्रायोफाइट्स",
    solutionEn: "Both statements I and II are correct according to NCERT Class 11 Biology.",
    solutionHi: "NCERT कक्षा 11 जीव विज्ञान के अनुसार कथन I और II दोनों सही हैं।",
    distractorAnalysis: [
      { optionIndex: 0, label: "A", reasonEn: "Statement II is also correct.", reasonHi: "कथन II भी सही है।" },
    ],
    ncertReference: "NCERT Class 11 Biology · Plant Kingdom",
    pyqConceptRef: "NCERT-based",
    difficulty: "Medium",
    difficultyTier: 2,
  };

  try {
    // 1. Transactional persistence creates 2 separate records (`en` and `hi`)
    const savedHi = await persistValidatedQuestionsToBank([sample], "hi");
    assert.equal(savedHi.length, 1);
    assert.equal(savedHi[0]!.canonicalId, canonId);

    const dbRows = await prisma.questionBank.findMany({
      where: { canonicalQuestionId: canonId },
    });
    assert.equal(dbRows.length, 2);
    const enRow = dbRows.find((r) => r.language === "en");
    const hiRow = dbRows.find((r) => r.language === "hi");
    assert.ok(enRow && hiRow);
    assert.equal(enRow.correctIndex, hiRow.correctIndex);
    // Ensure English record has NO Hindi text and Hindi record has Hindi text
    assert.doesNotMatch(enRow.text, /[\u0900-\u097F]/);
    assert.match(hiRow.text, /[\u0900-\u097F]/);

    // 2. Also insert an English-only canonical question (no `hi` row) for Test E
    await prisma.questionBank.create({
      data: {
        canonicalQuestionId: enOnlyCanonId,
        language: "en",
        subject: "Biology",
        chapter: uniqueTopic,
        topic: uniqueTopic,
        text: "English only question without Hindi translation",
        options: ["A1", "B1", "C1", "D1"],
        correctIndex: 0,
        explanation: "English only explanation",
        contentHash: crypto.createHash("sha256").update(enOnlyCanonId).digest("hex"),
        validationStatus: "VALIDATED",
      },
    });

    // 3. Test A — English mode retrieval returns English-only (no Hindi)
    const enSelected = await selectDbFirstQuestions({
      subject: "Biology",
      topic: uniqueTopic,
      language: "en",
      targetTier: 2,
      need: 5,
      excludeIds: new Set(),
    });
    assert.ok(enSelected.length >= 1);
    const matchedEn = enSelected.find((q) => q.canonicalId === canonId);
    assert.ok(matchedEn);
    assert.equal(matchedEn.textHi, undefined);
    assert.equal(matchedEn.optionsHi, undefined);
    assert.equal(matchedEn.solutionHi, undefined);

    // 4. Test B — Hindi mode retrieval returns ONLY canonical questions with HI version (excludes enOnlyCanonId!)
    const hiSelected = await selectDbFirstQuestions({
      subject: "Biology",
      topic: uniqueTopic,
      language: "hi",
      targetTier: 2,
      need: 5,
      excludeIds: new Set(),
    });
    assert.equal(hiSelected.length, 1);
    assert.equal(hiSelected[0]!.canonicalId, canonId);
    assert.match(hiSelected[0]!.textHi || "", /ब्रायोफाइट्स/);
    assert.equal(hiSelected[0]!.optionsHi?.length, 4);
    assert.equal(hiSelected[0]!.statementsBilingual?.length, 2);
    assert.match(hiSelected[0]!.statementsBilingual![0]!.hi, /उभयचर/);
    assert.match(hiSelected[0]!.solutionHi || "", /NCERT कक्षा 11/);

    // 5. Test D — Mid-session language switch by canonicalId
    const switchedToHi = await fetchQuestionsByCanonicalIds([canonId], "hi");
    assert.equal(switchedToHi.questions.length, 1);
    assert.equal(switchedToHi.missingHindiIds.length, 0);
    assert.match(switchedToHi.questions[0]!.textHi || "", /ब्रायोफाइट्स/);

    // 6. Test E — Missing Hindi translation is explicitly flagged (never silently English!)
    const missingHi = await fetchQuestionsByCanonicalIds([enOnlyCanonId], "hi");
    assert.equal(missingHi.questions.length, 0);
    assert.deepEqual(missingHi.missingHindiIds, [enOnlyCanonId]);
  } finally {
    await prisma.questionBank.deleteMany({
      where: { canonicalQuestionId: { in: [canonId, enOnlyCanonId] } },
    });
  }
});

test("Topic Quiz (Live DB): Biology -> The Living World -> 5 Questions in both en and hi", async () => {
  const enQs = await selectDbFirstQuestions({
    subject: "Biology",
    topic: "The Living World",
    language: "en",
    targetTier: 2,
    need: 5,
    excludeIds: new Set(),
  });
  assert.equal(enQs.length, 5);
  for (const q of enQs) {
    assert.equal(q.options.length, 4);
    assert.equal(q.textHi, undefined);
  }

  const hiQs = await selectDbFirstQuestions({
    subject: "Biology",
    topic: "The Living World",
    language: "hi",
    targetTier: 2,
    need: 5,
    excludeIds: new Set(),
  });
  assert.equal(hiQs.length, 5);
  for (const q of hiQs) {
    assert.equal(q.options.length, 4);
    assert.match(q.textHi || "", /[\u0900-\u097F]/);
  }
});

test("English-only quiz persistence is never blocked by missing Hindi translation", async () => {
  const canonId = `test-en-noblock-${crypto.randomUUID()}`;
  const enOnlyQ: RichBilingualQuestion = {
    id: canonId,
    canonicalId: canonId,
    subject: "Biology",
    chapter: "The Living World",
    topic: "Taxonomic Categories",
    questionType: "single_correct",
    text: "Which taxonomic category lies immediately above Genus in plant classification?",
    textEn: "Which taxonomic category lies immediately above Genus in plant classification?",
    options: ["Family", "Order", "Class", "Species"],
    optionsEn: ["Family", "Order", "Class", "Species"],
    correctIndex: 0,
    explanation: "In taxonomic hierarchy, closely related genera are grouped into a Family.",
    solutionEn: "Family is placed immediately above Genus and below Order.",
    difficulty: "Easy",
    difficultyTier: 1,
  };

  try {
    const saved = await persistValidatedQuestionsToBank([enOnlyQ], "en");
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.canonicalId, canonId);
    const dbRows = await prisma.questionBank.findMany({
      where: { canonicalQuestionId: canonId },
    });
    assert.equal(dbRows.length, 1);
    assert.equal(dbRows[0]!.language, "en");
  } finally {
    await prisma.questionBank.deleteMany({ where: { canonicalQuestionId: canonId } });
  }
});

test("NCERT Reader wires multi-provider fallback and explicit EMPTY_PAGE_CONTENT handling", () => {
  const aiGenSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ncert/ai-generator.ts"),
    "utf8"
  );
  assert.match(aiGenSrc, /generateWithFallbackProviders/);

  const startRouteSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/ncert/chapter/[documentId]/page/[pageNumber]/start/route.ts"),
    "utf8"
  );
  assert.match(startRouteSrc, /EMPTY_PAGE_CONTENT/);
});
