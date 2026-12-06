import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeCleanSolution } from "../src/lib/solutions/clean-solution";
import { sanitizeSolutionFormatting, validateAcademicSolution } from "../src/lib/questions/academic-solution-validator";

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("normalizeCleanSolution strips unnecessary Markdown headings and bold markers while preserving LaTeX & chemistry", () => {
  const raw = `### 1. Correct Answer
**Correct Answer: Option B**

### 2. Concept Used
**Resonance** stabilizes the **carboxylate ion** ($\\text{R-COO}^-$) via two equivalent structures.

### 3. Step-by-Step Solution
Step 1: Compare $K_a$ values: $10^{-5} > 10^{-10}$.
---
### 4. Final Answer
**Final Answer: Option B**`;

  const clean = normalizeCleanSolution(raw);

  assert.equal(clean.includes("###"), false, "Must strip canonical ### headings");
  assert.equal(clean.includes("---"), false, "Must strip horizontal rules");
  assert.equal(clean.includes("**"), false, "Must strip unnecessary **bold** wrappers");
  assert.ok(clean.includes("$\\text{R-COO}^-$"), "Must preserve LaTeX formulas");
  assert.ok(clean.includes("$10^{-5} > 10^{-10}$"), "Must preserve LaTeX inequalities");
  assert.ok(clean.includes("Final Answer: Option B"), "Must preserve Final Answer");
});

test("sanitizeSolutionFormatting and validateAcademicSolution produce clean output without raw ### headings", () => {
  const out = validateAcademicSolution({
    subject: "Chemistry",
    statementEn: "Which is most acidic?",
    optionsEn: { A: "Phenol", B: "Acetic acid", C: "Ethanol", D: "Water" },
    correctAnswer: "B",
    solutionEn: "Carboxylic acids are stronger acids than phenols.",
    solutionHi: "कार्बोक्सिलिक अम्ल फिनॉल से अधिक अम्लीय होते हैं।",
    recommendedAnswer: "B",
  });

  assert.equal(out.isValid, true);
  assert.equal(out.solutionEn.includes("###"), false);
  assert.equal(out.solutionHi.includes("###"), false);
  assert.equal(sanitizeSolutionFormatting("### 1. Concept Used\n**Test**").includes("###"), false);
});

test("AI route supports complete Sync Translation & Alignment enrichment, Translation Only, and Generate Metadata", () => {
  const aiRoute = readSrc("src/app/api/team/questions/ai/route.ts");

  assert.ok(aiRoute.includes('action === "translation_only"'));
  assert.ok(aiRoute.includes('action === "check_translation"'));
  assert.ok(aiRoute.includes("classifyQuestionMetadata"));
  assert.ok(aiRoute.includes("normalizeCleanSolution"));
  assert.ok(aiRoute.includes("prisma.$transaction"));
  assert.ok(aiRoute.includes('action === "generate_metadata"'));
});

test("UnifiedQuestionEditor does not fabricate pyqYear=2026 and exposes independent AI actions", () => {
  const editor = readSrc("src/components/questions/UnifiedQuestionEditor.tsx");

  assert.equal(
    editor.includes('initialQuestion?.pyqYear ? String(initialQuestion.pyqYear) : "2026"'),
    false,
    "Must not default pyqYear to hardcoded 2026"
  );
  assert.ok(editor.includes("Sync Translation &amp; Alignment"));
  assert.ok(editor.includes("Translation Only"));
  assert.ok(editor.includes("Generate Metadata"));
  assert.ok(editor.includes("handleGenerateMetadata"));
});
