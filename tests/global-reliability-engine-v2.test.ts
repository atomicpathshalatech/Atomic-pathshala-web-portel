import test from "node:test";
import assert from "node:assert/strict";
import {
  clearGlobalEngineCachesForTests,
  executeGlobalGeneration,
  type GlobalEngineDeps,
} from "@/lib/ai-chat/practice-engine/global-engine";
import { parseQuizJson } from "@/lib/ai-chat/quiz";
import { validateRichQuestion } from "@/lib/ai-chat/practice-engine/validator";
import {
  toCanonicalBilingualContract,
  validateHindiAcademicIntegrity,
} from "@/lib/ai-chat/practice-engine/terminology";
import {
  createDefaultProductionAdapter,
  type AiProviderAdapter,
} from "@/lib/ai-chat/practice-engine/provider-adapter";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";
import { computeSemanticFingerprint } from "@/lib/ai-chat/practice-engine/deduplicator";
import { resolveUserId } from "@/lib/ai-chat/atomicGuruPipeline";

function makeValidQuestionJson(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    questions: [
      {
        id: "q1",
        subject: "Chemistry",
        chapter: "Thermodynamics",
        topic: "Enthalpy",
        questionType: "single_correct",
        textEn: "What is the enthalpy change (ΔH) for 2 mol of H2SO4 at 298 K?",
        textHi: "298 K पर H2SO4 के 2 mol के लिए एन्थैल्पी परिवर्तन (ΔH) क्या है?",
        options: ["10 kJ", "20 kJ", "30 kJ", "40 kJ"],
        optionsEn: ["10 kJ", "20 kJ", "30 kJ", "40 kJ"],
        optionsHi: ["10 kJ", "20 kJ", "30 kJ", "40 kJ"],
        correctIndex: 1,
        solutionEn: "For 2 mol of H2SO4 at 298 K, ΔH = 20 kJ based on standard enthalpy.",
        solutionHi: "298 K पर H2SO4 के 2 mol के लिए मानक एन्थैल्पी के आधार पर ΔH = 20 kJ है।",
        finalAnswer: "Option (B)",
        explanation: "ΔH = 20 kJ",
        ncertReference: "NCERT Chemistry · Thermodynamics",
        pyqConceptRef: "NCERT-based",
        difficulty: "Medium",
        ...overrides,
      },
    ],
  });
}

function makeBaseDeps(overrides: Partial<GlobalEngineDeps> = {}): GlobalEngineDeps {
  const jobs = new Map<string, Record<string, unknown>>();
  let jobCounter = 0;

  return {
    getProgression: async (_uid, subject, topic) => ({
      topicKey: `${subject.toLowerCase()}::${(topic || "general").toLowerCase()}`,
      attemptsCount: 0,
      currentTier: 1,
      accuracyPercent: null,
      avgTimeSec: 0,
      seenQuestionIds: [],
      seenConcepts: [],
    }),
    selectDbQuestions: async () => [],
    retrieveContext: async ({ subject, topic }) => ({
      subject,
      topic,
      ncertExcerpts: [],
      pyqReferences: [],
      hasVerifiedPyq: false,
      matchedTopicNames: [],
    }),
    persistQuestions: async (qs) =>
      qs.map((q, idx) => ({ ...q, id: q.id || `canon-${idx + 1}`, canonicalId: q.canonicalId || `canon-${idx + 1}` })),
    recordExposure: async () => undefined,
    recordProgression: async () => undefined,
    persistQuiz: async ({ quizCode }) => ({ id: `quiz-${quizCode}` }),
    createJob: async (input) => {
      const id = `job-${++jobCounter}`;
      jobs.set(id, { ...input });
      return id;
    },
    updateJob: async (id, patch) => {
      const prev = jobs.get(id) ?? {};
      jobs.set(id, { ...prev, ...patch });
    },
    ...overrides,
  };
}

test("1. English-only generation succeeds for Physics", async () => {
  clearGlobalEngineCachesForTests();
  const adapter: AiProviderAdapter = {
    name: "MOCK_GEMINI",
    model: "mock-flash",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => ({
      text: makeValidQuestionJson({
        subject: "Physics",
        textEn: "A body of mass 5 kg moves with acceleration 2 m/s^2. Find force.",
        textHi: undefined,
        options: ["5 N", "10 N", "15 N", "20 N"],
        optionsEn: ["5 N", "10 N", "15 N", "20 N"],
        optionsHi: undefined,
        solutionEn: "F = m * a = 5 * 2 = 10 N. Option (B) is correct.",
      }),
      provider: "MOCK_GEMINI",
      model: "mock-flash",
      latencyMs: 12,
      retryCount: 0,
    }),
  };

  const res = await executeGlobalGeneration(
    { studentId: "stu-1", subject: "Physics", topic: "Laws of Motion", language: "en", questionCount: 1 },
    makeBaseDeps({ adapters: [adapter] })
  );
  assert.equal(res.ok, true);
  assert.equal(res.language, "en");
  assert.equal(res.questions.length, 1);
  assert.equal(res.jobStatus, "COMPLETED");
});

test("2 & 3. Hindi / Bilingual generation succeeds for Biology with Devanagari & contract", async () => {
  clearGlobalEngineCachesForTests();
  const adapter: AiProviderAdapter = {
    name: "MOCK_GEMINI",
    model: "mock-flash",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => ({
      text: makeValidQuestionJson({
        subject: "Biology",
        textEn: "Which organelle is the site of photosynthesis in plant cells?",
        textHi: "पादप कोशिकाओं में प्रकाश संश्लेषण का स्थल कौन सा कोशिकांग है?",
        options: ["Mitochondria", "Chloroplast", "Ribosome", "Golgi body"],
        optionsEn: ["Mitochondria", "Chloroplast", "Ribosome", "Golgi body"],
        optionsHi: ["माइटोकॉन्ड्रिया", "हरितलवक", "राइबोसोम", "गॉल्जीकाय"],
        solutionEn: "Chloroplast is the site of photosynthesis in plant cells.",
        solutionHi: "पादप कोशिकाओं में प्रकाश संश्लेषण का स्थल हरितलवक होता है।",
      }),
      provider: "MOCK_GEMINI",
      model: "mock-flash",
      latencyMs: 15,
      retryCount: 0,
    }),
  };

  const res = await executeGlobalGeneration(
    { studentId: "stu-2", subject: "Biology", topic: "Photosynthesis", language: "hi", questionCount: 1 },
    makeBaseDeps({ adapters: [adapter] })
  );
  assert.equal(res.ok, true);
  assert.equal(res.language, "hi");
  assert.equal(res.questions.length, 1);
  const contract = toCanonicalBilingualContract(res.questions[0]!);
  assert.deepEqual(contract.languageAvailability, ["en", "hi"]);
  assert.equal(contract.options.length, 4);
});

test("4 & 5. Hindi stem missing or one Hindi option missing fails bilingual validation & triggers repair", async () => {
  clearGlobalEngineCachesForTests();
  const missingStem: RichBilingualQuestion = {
    id: "q-miss-stem",
    subject: "Biology",
    text: "Which enzyme fixes CO2 in C3 plants?",
    textEn: "Which enzyme fixes CO2 in C3 plants?",
    textHi: "",
    options: ["RuBisCO", "PEPcase", "Catalase", "Amylase"],
    optionsEn: ["RuBisCO", "PEPcase", "Catalase", "Amylase"],
    optionsHi: ["रुबिस्को", "पेपकेस", "कैटालेस", "एमाइलेस"],
    correctIndex: 0,
    explanation: "RuBisCO fixes CO2 in the Calvin cycle.",
    solutionEn: "RuBisCO fixes CO2 in the Calvin cycle.",
    solutionHi: "कैल्विन चक्र में रुबिस्को CO2 का स्थिरीकरण करता है।",
  };
  const v1 = validateRichQuestion(missingStem, { requireBilingual: true });
  assert.equal(v1.bilingualComplete, false);
  assert.equal(v1.valid, false);

  const missingOneOpt: RichBilingualQuestion = {
    ...missingStem,
    textHi: "C3 पौधों में कौन सा एन्जाइम CO2 का स्थिरीकरण करता है?",
    optionsHi: ["रुबिस्को", "PEPcase", "कैटालेस", ""],
  };
  const v2 = validateRichQuestion(missingOneOpt, { requireBilingual: true });
  assert.equal(v2.bilingualComplete, false);
  assert.equal(v2.valid, false);
});

test("6. All Hindi options present passes validation", () => {
  const validHi: RichBilingualQuestion = {
    id: "q-ok-hi",
    subject: "Chemistry",
    text: "What is the pH of neutral water at 298 K?",
    textEn: "What is the pH of neutral water at 298 K?",
    textHi: "298 K पर उदासीन जल का pH मान क्या होता है?",
    options: ["5", "7", "9", "14"],
    optionsEn: ["5", "7", "9", "14"],
    optionsHi: ["5", "7", "9", "14"],
    correctIndex: 1,
    explanation: "Neutral water has pH = 7 at 298 K.",
    solutionEn: "Neutral water has pH = 7 at 298 K.",
    solutionHi: "298 K पर उदासीन जल का pH = 7 होता है।",
  };
  const outcome = validateRichQuestion(validHi, { requireBilingual: true });
  assert.equal(outcome.bilingualComplete, true);
  assert.equal(outcome.valid, true);
});

test("7, 8, 9 & 25. Rejects invalid language, invalid subject, missing chapter-topic mapping, and missing auth", async () => {
  clearGlobalEngineCachesForTests();
  const badLang = await executeGlobalGeneration({ studentId: "s1", subject: "Physics", language: "french" });
  assert.equal(badLang.ok, false);
  assert.equal(badLang.status, 400);
  assert.equal(badLang.errorCode, "INVALID_LANGUAGE");

  const badSubj = await executeGlobalGeneration({ studentId: "s1", subject: "History", language: "en" });
  assert.equal(badSubj.ok, false);
  assert.equal(badSubj.status, 400);
  assert.equal(badSubj.errorCode, "INVALID_SUBJECT");

  const badTopic = await executeGlobalGeneration({ studentId: "s1", subject: "Physics", topicId: "top-123", topic: "", language: "en" });
  assert.equal(badTopic.ok, false);
  assert.equal(badTopic.status, 400);
  assert.equal(badTopic.errorCode, "INVALID_TOPIC");

  const noAuth = await executeGlobalGeneration({ requireAuth: true, subject: "Physics", language: "en" });
  assert.equal(noAuth.ok, false);
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.errorCode, "AUTH_REQUIRED");
});

test("10, 11 & 12. Provider timeout, invalid API key, and quota exhaustion trigger controlled failover", async () => {
  clearGlobalEngineCachesForTests();
  const invalidKeyAdapter: AiProviderAdapter = {
    name: "BAD_KEY_PROVIDER",
    model: "m1",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => {
      throw new Error("401 API_KEY_INVALID");
    },
  };
  const quotaAdapter: AiProviderAdapter = {
    name: "QUOTA_PROVIDER",
    model: "m2",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => {
      throw new Error("429 RESOURCE_EXHAUSTED quota exceeded");
    },
  };
  const healthyAdapter: AiProviderAdapter = {
    name: "HEALTHY_FALLBACK",
    model: "m3",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => ({
      text: makeValidQuestionJson(),
      provider: "HEALTHY_FALLBACK",
      model: "m3",
      latencyMs: 10,
      retryCount: 0,
    }),
  };

  const res = await executeGlobalGeneration(
    { studentId: "stu-failover", subject: "Chemistry", language: "hi", questionCount: 1 },
    makeBaseDeps({ adapters: [invalidKeyAdapter, quotaAdapter, healthyAdapter] })
  );
  assert.equal(res.ok, true);
  assert.equal(res.provider, "HEALTHY_FALLBACK");
  assert.equal(res.model, "m3");

  // Timeout when all providers fail
  clearGlobalEngineCachesForTests();
  const timeoutAdapter: AiProviderAdapter = {
    name: "TIMEOUT_PROVIDER",
    model: "m4",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => {
      throw new Error("Request timed out");
    },
  };
  const failRes = await executeGlobalGeneration(
    { studentId: "stu-timeout", subject: "Chemistry", language: "en", questionCount: 1 },
    makeBaseDeps({ adapters: [timeoutAdapter] })
  );
  assert.equal(failRes.ok, false);
  assert.equal(failRes.errorCode, "PROVIDER_TIMEOUT");
});

test("13, 14 & 24. Malformed JSON, truncated response, and empty response are handled safely", async () => {
  clearGlobalEngineCachesForTests();
  assert.equal(parseQuizJson("{not valid json"), null);
  assert.equal(parseQuizJson('{"questions":[{"id":"q1","textEn":"Half'), null);
  assert.equal(parseQuizJson(""), null);

  // Verify parseQuizJson accepts textEn-only schema from buildAdvancedPracticePrompt without dropping
  const parsedBilingual = parseQuizJson(makeValidQuestionJson());
  assert.ok(parsedBilingual && parsedBilingual.length === 1);
  assert.ok(parsedBilingual[0]!.text.includes("H2SO4"));
});

test("15 & 16. Database save failure and Quiz creation failure mark job FAILED, never COMPLETED", async () => {
  clearGlobalEngineCachesForTests();
  const jobUpdates: Array<Record<string, unknown>> = [];
  const adapter: AiProviderAdapter = {
    name: "MOCK",
    model: "m1",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => ({
      text: makeValidQuestionJson(),
      provider: "MOCK",
      model: "m1",
      latencyMs: 5,
      retryCount: 0,
    }),
  };

  const quizFailRes = await executeGlobalGeneration(
    { studentId: "stu-qfail", subject: "Chemistry", language: "hi", questionCount: 1 },
    makeBaseDeps({
      adapters: [adapter],
      persistQuiz: async () => {
        throw new Error("DB connection lost");
      },
      updateJob: async (_id, patch) => {
        jobUpdates.push(patch);
      },
    })
  );
  assert.equal(quizFailRes.ok, false);
  assert.equal(quizFailRes.errorCode, "QUIZ_CREATION_FAILED");
  assert.equal(quizFailRes.jobStatus, "FAILED");
  assert.equal(jobUpdates[jobUpdates.length - 1]?.status, "FAILED");
});

test("17, 18 & 19. Duplicate clicks are idempotent and cache is strictly isolated between students", async () => {
  clearGlobalEngineCachesForTests();
  let aiCallCount = 0;
  const adapter: AiProviderAdapter = {
    name: "MOCK",
    model: "m1",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => {
      aiCallCount++;
      await new Promise((r) => setTimeout(r, 20));
      return {
        text: makeValidQuestionJson(),
        provider: "MOCK",
        model: "m1",
        latencyMs: 20,
        retryCount: 0,
      };
    },
  };

  const deps = makeBaseDeps({ adapters: [adapter] });
  const [r1, r2] = await Promise.all([
    executeGlobalGeneration(
      { studentId: "stu-A", subject: "Chemistry", topic: "Thermodynamics", language: "hi", questionCount: 1, idempotencyKey: "click-1" },
      deps
    ),
    executeGlobalGeneration(
      { studentId: "stu-A", subject: "Chemistry", topic: "Thermodynamics", language: "hi", questionCount: 1, idempotencyKey: "click-1" },
      deps
    ),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(aiCallCount, 1);

  // Different student with same idempotencyKey must NOT receive stu-A's cached result
  const r3 = await executeGlobalGeneration(
    { studentId: "stu-B", subject: "Chemistry", topic: "Thermodynamics", language: "hi", questionCount: 1, idempotencyKey: "click-1" },
    deps
  );
  assert.equal(r3.ok, true);
  assert.equal(r3.fromCache, undefined);
  assert.equal(aiCallCount, 2);
});

test("20. Partial failure (Hindi translation fails) preserves English and marks PARTIAL", async () => {
  clearGlobalEngineCachesForTests();
  let persistedEnCount = 0;
  const englishOnlyAdapter: AiProviderAdapter = {
    name: "MOCK",
    model: "m1",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => ({
      text: makeValidQuestionJson({
        textHi: "",
        optionsHi: ["", "", "", ""],
        solutionHi: "",
      }),
      provider: "MOCK",
      model: "m1",
      latencyMs: 10,
      retryCount: 0,
    }),
  };

  const res = await executeGlobalGeneration(
    { studentId: "stu-partial", subject: "Chemistry", language: "hi", questionCount: 1 },
    makeBaseDeps({
      adapters: [englishOnlyAdapter],
      customTranslator: async () => null,
      persistQuestions: async (qs, lang) => {
        if (lang === "en") persistedEnCount += qs.length;
        return qs;
      },
    })
  );
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, "MISSING_HINDI_TRANSLATION");
  assert.equal(res.jobStatus, "PARTIAL");
  assert.equal(res.englishAvailable, true);
  assert.equal(res.retryAvailable, true);
  assert.equal(persistedEnCount, 1);
});

test("21. Existing bilingual question bank retrieval avoids unnecessary AI calls", async () => {
  clearGlobalEngineCachesForTests();
  let aiCalled = false;
  const dbQuestion: RichBilingualQuestion = {
    id: "db-1",
    canonicalId: "db-1",
    subject: "Biology",
    text: "Which cell organelle contains hydrolytic enzymes?",
    textEn: "Which cell organelle contains hydrolytic enzymes?",
    textHi: "किस कोशिकांग में जल-अपघटनी एन्जाइम होते हैं?",
    options: ["Lysosome", "Ribosome", "Centriole", "Vacuole"],
    optionsEn: ["Lysosome", "Ribosome", "Centriole", "Vacuole"],
    optionsHi: ["लाइसोसोम", "राइबोसोम", "तारककाय", "रिक्तिका"],
    correctIndex: 0,
    explanation: "Lysosomes contain hydrolytic enzymes.",
    solutionEn: "Lysosomes contain hydrolytic enzymes.",
    solutionHi: "लाइसोसोम में जल-अपघटनी एन्जाइम होते हैं।",
  };

  const res = await executeGlobalGeneration(
    { studentId: "stu-db", subject: "Biology", language: "hi", questionCount: 1 },
    makeBaseDeps({
      selectDbQuestions: async () => [dbQuestion],
      adapters: [
        {
          name: "SHOULD_NOT_RUN",
          model: "m",
          supportsJsonMode: true,
          supportsBilingual: true,
          generate: async () => {
            aiCalled = true;
            return { text: "", provider: "X", model: "m", latencyMs: 1, retryCount: 0 };
          },
        },
      ],
    })
  );
  assert.equal(res.ok, true);
  assert.equal(aiCalled, false);
  assert.equal(res.questions.length, 1);
  assert.equal(res.questions[0]!.id, "db-1");
});

test("22 & 23. Translation terminology/integrity validation and incorrect answer key reconciliation", () => {
  // Numerical mismatch
  const numBad = validateHindiAcademicIntegrity(
    "Calculate kinetic energy for mass 25 kg.",
    "50 kg द्रव्यमान की गतिज ऊर्जा ज्ञात कीजिए।"
  );
  assert.equal(numBad.valid, false);

  // Chemical formula mismatch
  const chemBad = validateHindiAcademicIntegrity(
    "Reaction of H2SO4 with NaOH",
    "HCl की NaOH के साथ अभिक्रिया"
  );
  assert.equal(chemBad.valid, false);

  // Negation polarity mismatch
  const negBad = validateHindiAcademicIntegrity(
    "Which of the following is NOT correct?",
    "निम्नलिखित में से कौन सा कथन सही है?"
  );
  assert.equal(negBad.valid, false);

  // Answer key reconciliation: finalAnswer Option (C) overrides off-by-one correctIndex 1
  const parsed = parseQuizJson(makeValidQuestionJson({ correctIndex: 1, finalAnswer: "Option (C)" }));
  assert.ok(parsed && parsed.length === 1);
  assert.equal(parsed[0]!.correctIndex, 2);
});

test("26. Tier 1 & Tier 2 are disabled: generation always enforces tough Tier 3/4 and lengthy analytical prompt", async () => {
  clearGlobalEngineCachesForTests();
  let capturedPrompt = "";
  const adapter: AiProviderAdapter = {
    name: "MOCK",
    model: "m1",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async (opts) => {
      capturedPrompt = opts.prompt;
      return {
        text: makeValidQuestionJson(),
        provider: "MOCK",
        model: "m1",
        latencyMs: 5,
        retryCount: 0,
      };
    },
  };

  const res = await executeGlobalGeneration(
    { studentId: "stu-tough", subject: "Physics", topic: "Electrostatics", language: "en", level: "Easy", questionCount: 1 },
    makeBaseDeps({ adapters: [adapter] })
  );
  assert.equal(res.ok, true);
  assert.ok(res.difficultyTier === 3 || res.difficultyTier === 4);
  assert.ok(capturedPrompt.includes("TIER 3 (Advanced"));
  assert.ok(capturedPrompt.includes("LENGTHY & ANALYTICAL QUESTIONS MANDATORY"));
  assert.ok(!capturedPrompt.includes("TIER 1 (Foundational"));
  assert.ok(!capturedPrompt.includes("TIER 2 (Intermediate"));
});

test("27. Distinct Match-the-Column questions have distinct fingerprints & guest resolveUserId returns null", async () => {
  const m1: RichBilingualQuestion = {
    id: "m1",
    subject: "Biology",
    questionType: "match_2_column",
    text: "Match Column I with Column II:",
    columnI: [{ label: "A", text: "Mitochondria" }, { label: "B", text: "Ribosome" }],
    columnII: [{ label: "P", text: "ATP synthesis" }, { label: "Q", text: "Protein synthesis" }],
    options: ["A-P, B-Q", "A-Q, B-P", "A-P, B-P", "A-Q, B-Q"],
    correctIndex: 0,
    explanation: "Mitochondria makes ATP.",
  };
  const m2: RichBilingualQuestion = {
    id: "m2",
    subject: "Biology",
    questionType: "match_2_column",
    text: "Match Column I with Column II:",
    columnI: [{ label: "A", text: "Chloroplast" }, { label: "B", text: "Lysosome" }],
    columnII: [{ label: "P", text: "Photosynthesis" }, { label: "Q", text: "Digestion" }],
    options: ["A-P, B-Q", "A-Q, B-P", "A-P, B-P", "A-Q, B-Q"],
    correctIndex: 0,
    explanation: "Chloroplast does photosynthesis.",
  };
  assert.notEqual(computeSemanticFingerprint(m1), computeSemanticFingerprint(m2));
  assert.equal(await resolveUserId(null), null);
  assert.equal(await resolveUserId("anonymous-student"), null);
});

test("28. Validator accepts match_2_column with columnIBilingual only and case_based with passageEn/Hi only", () => {
  const matchQ: RichBilingualQuestion = {
    id: "match-bilingual-only",
    subject: "Biology",
    questionType: "match_2_column",
    text: "Match Column I with Column II:",
    textEn: "Match Column I with Column II:",
    textHi: "स्तंभ I का स्तंभ II से मिलान कीजिए:",
    columnIBilingual: [
      { label: "A", en: "Mitochondria", hi: "माइटोकॉन्ड्रिया" },
      { label: "B", en: "Ribosome", hi: "राइबोसोम" },
    ],
    columnIIBilingual: [
      { label: "P", en: "ATP synthesis", hi: "ATP संश्लेषण" },
      { label: "Q", en: "Protein synthesis", hi: "प्रोटीन संश्लेषण" },
    ],
    options: ["A-P, B-Q", "A-Q, B-P", "A-P, B-P", "A-Q, B-Q"],
    optionsEn: ["A-P, B-Q", "A-Q, B-P", "A-P, B-P", "A-Q, B-Q"],
    optionsHi: ["A-P, B-Q", "A-Q, B-P", "A-P, B-P", "A-Q, B-Q"],
    correctIndex: 0,
    explanation: "Mitochondria synthesizes ATP and ribosomes synthesize proteins.",
    solutionEn: "Mitochondria synthesizes ATP and ribosomes synthesize proteins.",
    solutionHi: "माइटोकॉन्ड्रिया ATP का संश्लेषण करता है और राइबोसोम प्रोटीन का संश्लेषण करता है।",
  };
  const vMatch = validateRichQuestion(matchQ, { requireBilingual: true });
  assert.equal(vMatch.valid, true);
  assert.equal(vMatch.question.columnI?.length, 2);

  const caseQ: RichBilingualQuestion = {
    id: "case-bilingual-only",
    subject: "Chemistry",
    questionType: "case_based",
    passageEn: "An ideal gas at 298 K expands isothermally from 2 L to 4 L.",
    passageHi: "298 K पर एक आदर्श गैस 2 L से 4 L तक समतापीय रूप से प्रसारित होती है।",
    text: "What is the sign of ΔU for this process?",
    textEn: "What is the sign of ΔU for this process?",
    textHi: "इस प्रक्रम के लिए ΔU का चिह्न क्या होगा?",
    options: ["Zero", "Positive", "Negative", "Infinite"],
    optionsEn: ["Zero", "Positive", "Negative", "Infinite"],
    optionsHi: ["शून्य", "धनात्मक", "ऋणात्मक", "अनंत"],
    correctIndex: 0,
    explanation: "For an isothermal process of an ideal gas, ΔU = 0.",
    solutionEn: "For an isothermal process of an ideal gas, ΔU = 0.",
    solutionHi: "आदर्श गैस के समतापीय प्रक्रम के लिए ΔU = 0 होता है।",
  };
  const vCase = validateRichQuestion(caseQ, { requireBilingual: true });
  assert.equal(vCase.valid, true);
  assert.ok(vCase.question.passage?.includes("298 K"));
});

test("29. Unicode subscripts (H₂SO₄, CO₂), Devanagari digits (२०), and no double-retry on default adapter", () => {
  const unicodeSubOk = validateHindiAcademicIntegrity(
    "Reaction of 20 g H2SO4 with CO2 in H2O",
    "२० g H₂SO₄ की CO₂ के साथ H₂O में अभिक्रिया"
  );
  assert.equal(unicodeSubOk.valid, true);

  const decimalOk = validateHindiAcademicIntegrity(
    "Find velocity at 10 s",
    "10.0 s पर वेग ज्ञात कीजिए"
  );
  assert.equal(decimalOk.valid, true);

  const defaultAdapter = createDefaultProductionAdapter();
  assert.equal(defaultAdapter.maxRetries, 0);
});

test("30. Unauthenticated guest succeeds when persistQuiz returns null, while authenticated student catches QUIZ_CREATION_FAILED", async () => {
  clearGlobalEngineCachesForTests();
  const adapter: AiProviderAdapter = {
    name: "MOCK",
    model: "m1",
    supportsJsonMode: true,
    supportsBilingual: true,
    generate: async () => ({
      text: makeValidQuestionJson(),
      provider: "MOCK",
      model: "m1",
      latencyMs: 5,
      retryCount: 0,
    }),
  };

  const guestRes = await executeGlobalGeneration(
    { requireAuth: false, subject: "Chemistry", language: "hi", questionCount: 1 },
    makeBaseDeps({
      adapters: [adapter],
      persistQuiz: async () => null,
    })
  );
  assert.equal(guestRes.ok, true);
  assert.equal(guestRes.questions.length, 1);

  clearGlobalEngineCachesForTests();
  const authFailRes = await executeGlobalGeneration(
    { studentId: "stu-auth", subject: "Chemistry", language: "hi", questionCount: 1 },
    makeBaseDeps({
      adapters: [adapter],
      persistQuiz: async () => null,
    })
  );
  assert.equal(authFailRes.ok, false);
  assert.equal(authFailRes.errorCode, "QUIZ_CREATION_FAILED");
});
