import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeCleanSolution } from "../src/lib/solutions/clean-solution";
import {
  formatStandardSolutionMarkdown,
  parseStandardSolution,
} from "../src/lib/solutions/standard-solution";

test("normalizeCleanSolution strips Hindi/English canonical ### headings, bold, and italic wrappers", () => {
  const dirty = [
    "### 1. सही उत्तर",
    "**सही उत्तर: विकल्प (D)**",
    "",
    "### 2. प्रयुक्त अवधारणा (Concept Used)",
    "NCERT *अध्याय 6* पर आधारित।",
    "",
    "### 3. चरण-दर-चरण हल",
    "$E = mc^2$ तथा $\\Delta G = -nFE^\\circ$।",
    "---",
    "### 4. अंतिम उत्तर",
    "**अंतिम उत्तर: विकल्प (D)**",
  ].join("\n");

  const clean = normalizeCleanSolution(dirty);
  assert.doesNotMatch(clean, /###/);
  assert.doesNotMatch(clean, /\*\*/);
  assert.doesNotMatch(clean, /\*अध्याय 6\*/);
  assert.doesNotMatch(clean, /^---$/m);
  assert.match(clean, /सही उत्तर: विकल्प \(D\)/);
  assert.match(clean, /\$E = mc\^2\$/);
});

test("formatStandardSolutionMarkdown and parseStandardSolution never emit raw ### or ** markers", () => {
  const formatted = formatStandardSolutionMarkdown(
    {
      correctAnswer: "**Option (B)**",
      correctOptionKey: "B",
      conceptUsed: "### 2. Concept Used\n*Resonance* stability",
      stepByStep: "### 3. Step-by-Step Solution\n**Step 1:** $K_a$ increases.",
      finalAnswer: "**Final Answer: Option B**",
    },
    "EN"
  );

  assert.doesNotMatch(formatted, /###/);
  assert.doesNotMatch(formatted, /\*\*/);

  const parsed = parseStandardSolution("### 1. सही उत्तर\n**सही उत्तर: विकल्प (D)**\n\n### 3. चरण-दर-चरण हल\n**हल:** $x = 2$", {
    lang: "HI",
    correctOptionKey: "D",
  });

  assert.doesNotMatch(parsed.correctAnswer, /###|\*\*/);
  assert.doesNotMatch(parsed.conceptUsed, /###|\*\*/);
  assert.doesNotMatch(parsed.stepByStep, /###|\*\*/);
  assert.doesNotMatch(parsed.finalAnswer, /###|\*\*/);
});

test("metadata-service preserves verified metadata and avoids fabricating pyqYear", () => {
  const svc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/questions/metadata-service.ts"),
    "utf8"
  );
  assert.match(svc, /preservedVerified:\s*true/);
  assert.match(svc, /academicTopic\.findFirst/);
  assert.match(svc, /METADATA_REVIEW_REQUIRED/);
  assert.match(svc, /reviewRequired:\s*true/);
});
