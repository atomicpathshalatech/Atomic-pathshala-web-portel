import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  hasDevanagari,
  isLanguageNeutralOption,
  normalizeBilingualOptions,
} from "../src/lib/ai-chat/practice-engine/bilingual-normalizer";
import { validateRichQuestion } from "../src/lib/ai-chat/practice-engine/validator";
import { TEAM_NAV_CONFIG } from "../src/lib/navigation/team-nav";
import { PERMISSIONS, ROLE_PERMISSION_DEFAULTS } from "../src/lib/rbac/permissions";

test("normalizeBilingualOptions maps standard NEET structural options to Hindi", () => {
  const res = normalizeBilingualOptions(
    [
      "Statement I and II both are correct",
      "Statement I and II both are incorrect",
      "Only Statement I is correct",
      "Only Statement II is correct",
    ],
    [
      "Statement I and II both are correct",
      "Statement I and II both are incorrect",
      "Only Statement I is correct",
      "Only Statement II is correct",
    ]
  );

  assert.equal(res.allOptionsBilingualReady, true);
  assert.equal(res.optionsHi.length, 4);
  assert.ok(res.optionsHi.every((o) => hasDevanagari(o)));
  assert.equal(res.optionsHi[0], "कथन I और II दोनों सही हैं");
});

test("normalizeBilingualOptions treats numeric, unit, and match-code options as language-neutral", () => {
  assert.equal(isLanguageNeutralOption("(A-S), (B-R), (C-Q), (D-P)"), true);
  assert.equal(isLanguageNeutralOption("1.758820 × 10^11 C/kg"), true);
  assert.equal(isLanguageNeutralOption("20%"), true);
  assert.equal(isLanguageNeutralOption("AUG"), true);

  const res = normalizeBilingualOptions(
    ["(A-S), (B-R), (C-Q), (D-P)", "(A-P), (B-Q), (C-R), (D-S)", "(A-R), (B-S), (C-P), (D-Q)", "(A-Q), (B-P), (C-S), (D-R)"],
    ["(A-S), (B-R), (C-Q), (D-P)", "(A-P), (B-Q), (C-R), (D-S)", "(A-R), (B-S), (C-P), (D-Q)", "(A-Q), (B-P), (C-S), (D-R)"]
  );
  assert.equal(res.allOptionsBilingualReady, true);
});

test("normalizeBilingualOptions rejects untranslated English prose options for Hindi mode", () => {
  const res = normalizeBilingualOptions(
    ["Mitochondria", "Ribosome", "Golgi apparatus", "Lysosome"],
    ["Mitochondria", "Ribosome", "Golgi apparatus", "Lysosome"]
  );
  assert.equal(res.allOptionsBilingualReady, false);
});

test("validateRichQuestion rejects English-only prose options in optionsHi when requireBilingual=true", () => {
  const outcome = validateRichQuestion(
    {
      id: "q-test-1",
      subject: "Biology",
      chapter: "The Living World",
      topic: "Taxonomic Categories",
      text: "Which is the basic unit of classification?",
      textEn: "Which is the basic unit of classification?",
      textHi: "वर्गीकरण की मूल इकाई कौन-सी है?",
      options: ["Species", "Genus", "Family", "Order"],
      optionsEn: ["Species", "Genus", "Family", "Order"],
      optionsHi: ["Species", "Genus", "Family", "Order"],
      correctIndex: 0,
      explanation: "Species is the basic unit of biological classification in taxonomy.",
      solutionEn: "Species is the basic unit of biological classification in taxonomy.",
      solutionHi: "जाति (Species) जैविक वर्गीकरण की मूल इकाई है।",
      questionType: "single_correct",
    },
    { requireBilingual: true }
  );

  assert.equal(outcome.bilingualComplete, false);
  assert.equal(outcome.valid, false);
});

test("validateRichQuestion accepts complete bilingual question with Hindi options", () => {
  const outcome = validateRichQuestion(
    {
      id: "q-test-2",
      subject: "Biology",
      chapter: "The Living World",
      topic: "Taxonomic Categories",
      text: "Which is the basic unit of classification?",
      textEn: "Which is the basic unit of classification?",
      textHi: "वर्गीकरण की मूल इकाई कौन-सी है?",
      options: ["Species", "Genus", "Family", "Order"],
      optionsEn: ["Species", "Genus", "Family", "Order"],
      optionsHi: ["जाति (Species)", "वंश (Genus)", "कुल (Family)", "गण (Order)"],
      correctIndex: 0,
      explanation: "Species is the basic unit of biological classification in taxonomy.",
      solutionEn: "Species is the basic unit of biological classification in taxonomy.",
      solutionHi: "जाति (Species) जैविक वर्गीकरण की मूल इकाई है।",
      questionType: "single_correct",
    },
    { requireBilingual: true }
  );

  assert.equal(outcome.bilingualComplete, true);
  assert.equal(outcome.valid, true);
});

test("NCERT Smart Highlights is wired into Team/Admin nav, RBAC defaults, and Student NCERT Reader", () => {
  const teachingGroup = TEAM_NAV_CONFIG.find((g) => g.title === "Teaching");
  assert.ok(teachingGroup, "Teaching nav group must exist");
  const hlItem = teachingGroup.items.find((i) => i.href === "/team/ncert/highlights");
  assert.ok(hlItem, "/team/ncert/highlights must be present in TEAM_NAV_CONFIG");
  assert.equal(hlItem.permission, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

  assert.ok(ROLE_PERMISSION_DEFAULTS.TEACHER?.includes(PERMISSIONS.NCERT_HIGHLIGHT_REVIEW));
  assert.ok(ROLE_PERMISSION_DEFAULTS.CONTENT_CREATOR?.includes(PERMISSIONS.NCERT_HIGHLIGHT_REVIEW));
  assert.ok(ROLE_PERMISSION_DEFAULTS.SME?.includes(PERMISSIONS.NCERT_HIGHLIGHT_REVIEW));

  const adminClient = fs.readFileSync(
    path.join(process.cwd(), "src/app/(team)/team/ncert/NcertAdminClient.tsx"),
    "utf8"
  );
  assert.ok(adminClient.includes('href="/team/ncert/highlights"'));

  const studentReader = fs.readFileSync(
    path.join(process.cwd(), "src/app/(student)/practice/ncert/[documentId]/page.tsx"),
    "utf8"
  );
  assert.ok(studentReader.includes("NcertOriginalPageViewer"));
  assert.ok(studentReader.includes('showHighlights={leftView === "HIGHLIGHTS"}'));
  assert.ok(studentReader.includes("Smart Highlights"));
});
