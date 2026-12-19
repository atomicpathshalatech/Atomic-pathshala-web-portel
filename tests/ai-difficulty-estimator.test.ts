import { test } from "node:test";
import assert from "node:assert/strict";
import {
  estimateDifficulty,
  reconcileDifficulty,
} from "@/lib/ai-question-engine/difficulty-estimator";

test("trivial recall scores lower than a multi-step numerical (Physics)", () => {
  const trivial = estimateDifficulty({
    subject: "Physics",
    statement: "What is the SI unit of force?",
    options: { A: "Newton", B: "Joule", C: "Watt", D: "Pascal" },
    solution: "The SI unit of force is the newton (N).",
  });

  const hard = estimateDifficulty({
    subject: "Physics",
    statement:
      "A 2 kg block slides down a 30° incline of length 5 m with friction coefficient 0.2. Find its speed at the bottom.",
    options: { A: "6.1 m/s", B: "6.4 m/s", C: "6.8 m/s", D: "7.0 m/s" },
    solution:
      "Step 1: a = g(sinθ − μcosθ) = 9.8(0.5 − 0.2×0.866) = 3.2 m/s^2.\n" +
      "Step 2: v^2 = u^2 + 2as = 0 + 2×3.2×5 = 32.\n" +
      "Step 3: v = √32 = 5.66 m/s. Therefore the block reaches ≈ 6.4 m/s.",
  });

  assert.ok(
    hard.score > trivial.score,
    `expected hard (${hard.score}) > trivial (${trivial.score})`
  );
  assert.equal(trivial.level, "EASY");
  assert.ok(["HARD", "ULTRA"].includes(hard.level), `got ${hard.level}`);
});

test("multi-statement Biology reads harder than single-fact recall", () => {
  const recall = estimateDifficulty({
    subject: "Biology",
    statement: "Mitochondria is known as the powerhouse of the cell. True or false?",
    options: { A: "True", B: "False", C: "Partly", D: "Cannot say" },
  });

  const analysis = estimateDifficulty({
    subject: "Biology",
    statement:
      "Consider the following statements about photosynthesis. Statement I: All chlorophyll molecules absorb light. " +
      "Statement II: Only chlorophyll a is the primary pigment. Which of the following statements is correct, except where noted?",
    options: {
      A: "Both statements are correct",
      B: "Only Statement I is correct",
      C: "Only Statement II is correct",
      D: "Neither statement is correct",
    },
  });

  assert.ok(
    analysis.score > recall.score,
    `expected analysis (${analysis.score}) > recall (${recall.score})`
  );
});

test("reconcile tolerates a one-band gap, flags a two-band gap", () => {
  const easyEstimate = estimateDifficulty({
    subject: "Physics",
    statement: "Name the SI unit of current.",
    options: { A: "Ampere", B: "Volt", C: "Ohm", D: "Watt" },
  });

  // Requested MEDIUM, estimated EASY → one band → tolerated.
  const near = reconcileDifficulty("MEDIUM", easyEstimate);
  assert.equal(near.agree, true);
  assert.equal(near.flag, null);

  // Requested ULTRA, estimated EASY → three bands → flagged.
  const far = reconcileDifficulty("ULTRA", easyEstimate);
  assert.equal(far.agree, false);
  assert.ok(far.bandsApart >= 2);
  assert.ok(far.flag && far.flag.includes("ULTRA"));
});

test("estimate exposes transparent signals and clamps score to 0..100", () => {
  const e = estimateDifficulty({
    subject: "Chemistry",
    statement:
      "Calculate the pH of a 0.01 M HCl solution and the concentration of OH- ions at 25°C.",
    options: { A: "2.0", B: "2.4", C: "1.8", D: "2.2" },
    solution:
      "Step 1: [H+] = 0.01 M.\nStep 2: pH = -log(0.01) = 2.\nStep 3: [OH-] = 1e-14 / 0.01 = 1e-12 M.",
  });
  assert.ok(e.score >= 0 && e.score <= 100);
  assert.ok(e.signals.numericCount > 0);
  assert.ok(e.signals.stepCount > 0);
});
