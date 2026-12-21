import test from "node:test";
import assert from "node:assert/strict";
import { stripEmbeddedOptions, normalizeQuestionStatement } from "../src/lib/questions/structure-parser";

test("stripEmbeddedOptions & normalizeQuestionStatement preserve (a)-(d) sub-statements when A-D options are populated (Q27/Q41 regression)", () => {
  const stemEn =
    "Consider a particle of mass m moving in a vertical circle. Analyze the following statements:\n" +
    "(a) The net force acting on the particle is the vector sum of T and mg.\n" +
    "(b) For small angles, the component of weight perpendicular to the string is approximately mg * theta.\n" +
    "(c) The tension force is always equal to the centripetal force.\n" +
    "(d) Equilibrium of the particle is possible if the net force is zero at all points.\n" +
    "Choose the correct answer from the options given below:";

  const optsEn = {
    A: "(a) and (b) only",
    B: "(b) and (c) only",
    C: "(c) and (d) only",
    D: "(a), (b) and (d) only",
  };

  const s1 = stripEmbeddedOptions(stemEn, optsEn);
  assert.equal(s1.hasRemovedEmbeddedOptions, false);
  assert.equal(s1.cleanStem, stemEn);

  const n1 = normalizeQuestionStatement(stemEn, "STATEMENT_BASED", optsEn);
  assert.ok(n1.cleanStatement.includes("(a) The net force"));
  assert.ok(n1.cleanStatement.includes("(d) Equilibrium of the particle"));
});

test("stripEmbeddedOptions preserves Hindi (a)-(d) sub-statements even when existingOptions is omitted", () => {
  const stemHi =
    "एक लिफ्ट 'a' त्वरण के साथ ऊपर की ओर गति कर रही है। निम्नलिखित कथनों का विश्लेषण कीजिए:\n" +
    "(a) व्यक्ति का आभासी भार W = m(g + a) द्वारा दिया जाता है।\n" +
    "(b) यदि लिफ्ट की केबल टूट जाए, तो आभासी भार शून्य हो जाता है।\n" +
    "(c) वजन मापने वाली मशीन अभिलंब बल को मापती है।\n" +
    "(d) यदि लिफ्ट नियत वेग से चलती है, तो आभासी भार कम होता है।";

  const s = stripEmbeddedOptions(stemHi, null);
  assert.equal(s.hasRemovedEmbeddedOptions, false);
  assert.ok(s.cleanStem.includes("(a) व्यक्ति का आभासी भार"));
  assert.ok(s.cleanStem.includes("(d) यदि लिफ्ट नियत वेग से"));
});

test("stripEmbeddedOptions still extracts genuine embedded options when existingOptions is null", () => {
  const raw =
    "What is the SI unit of force?\n(A) Joule\n(B) Newton\n(C) Watt\n(D) Pascal";

  const s = stripEmbeddedOptions(raw, null);
  assert.equal(s.hasRemovedEmbeddedOptions, true);
  assert.equal(s.cleanStem, "What is the SI unit of force?");
  assert.equal(s.extractedOptions?.B, "Newton");
});
