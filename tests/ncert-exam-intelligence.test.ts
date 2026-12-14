import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NcertHighlightCategory } from "@prisma/client";

import {
  analyzePageHybrid,
  computeTextHash,
  segmentNcertText,
} from "../src/lib/ai-ncert-highlights/deterministic-analyzer";
import {
  matchSegmentAgainstPyqs,
  tokenizeConceptText,
  type VerifiedPyqRecord,
} from "../src/lib/ai-ncert-highlights/pyq-matcher";

test("segmentNcertText preserves exact verbatim offsets for English and Hindi NCERT text", () => {
  const sample =
    "NCERT Page 4. Mitosis is called equational division because chromosome number remains identical in daughter cells. " +
    "अर्धसूत्री विभाजन के दौरान समजात गुणसूत्रों के बीच जीन विनिमय (Crossing over) होता है। " +
    "Fig. 10.2 illustrates the stages of prophase I including pachytene.";

  const segs = segmentNcertText(sample);
  assert.ok(segs.length >= 3, "Should extract all 3 sentences");
  for (const s of segs) {
    assert.equal(sample.slice(s.startOffset, s.endOffset), s.quote);
  }
});

test("matchSegmentAgainstPyqs only matches real PYQ records and never fabricates years", () => {
  const pyqs: VerifiedPyqRecord[] = [
    {
      sourceId: "q-pyq-2022",
      provenance: "QuestionBank_PYQ",
      exam: "NEET",
      year: 2022,
      chapter: "Cell Cycle and Cell Division",
      ncertLine: "Crossing over takes place during pachytene stage",
      snippet: "During meiosis, crossing over between non-sister chromatids occurs in pachytene stage.",
      tokens: tokenizeConceptText("meiosis crossing over non-sister chromatids pachytene stage"),
    },
  ];

  const matched = matchSegmentAgainstPyqs(
    "Crossing over takes place during pachytene stage of prophase I in meiosis between non-sister chromatids.",
    pyqs,
    "Cell Cycle and Cell Division"
  );
  assert.equal(matched.length, 1);
  assert.equal(matched[0]!.year, 2022);
  assert.equal(matched[0]!.exam, "NEET");

  const unmatched = matchSegmentAgainstPyqs(
    "The boiling point of pure water at 1 atm pressure is 373.15 K.",
    pyqs,
    "Thermodynamics"
  );
  assert.equal(unmatched.length, 0);
});

test("analyzePageHybrid classifies PYQ_ASKED, FIGURE_TABLE, PREDICTION_2027, and CORE_CONCEPT without overlaps", () => {
  const text = [
    "Crossing over takes place during pachytene stage of meiosis between non-sister chromatids of homologous chromosomes.",
    "Fig. 10.3 shows the chiasmata formation during diplotene stage.",
    "Unlike mitosis, meiosis occurs only in diploid reproductive cells because haploid gametes must be formed.",
    "The process of cell division is defined as equational when chromosome number is conserved.",
  ].join(" ");

  const pyqs: VerifiedPyqRecord[] = [
    {
      sourceId: "q-pyq-2020",
      provenance: "QuestionBank_PYQ",
      exam: "NEET",
      year: 2020,
      chapter: "Cell Cycle",
      ncertLine: "Crossing over takes place during pachytene",
      snippet: "Crossing over occurs during pachytene stage of meiosis in homologous chromosomes.",
      tokens: tokenizeConceptText("crossing over pachytene stage meiosis homologous chromosomes non-sister chromatids"),
    },
  ];

  const out = analyzePageHybrid({
    extractedText: text,
    subject: "Biology",
    chapterTitle: "Cell Cycle",
    pyqs,
  });

  assert.ok(out.candidates.length >= 3);
  const categories = new Set(out.candidates.map((c) => c.category));
  assert.ok(categories.has(NcertHighlightCategory.PYQ_ASKED));
  assert.ok(categories.has(NcertHighlightCategory.FIGURE_TABLE));
  assert.ok(
    categories.has(NcertHighlightCategory.PREDICTION_2027) ||
      categories.has(NcertHighlightCategory.CORE_CONCEPT)
  );

  // Check non-overlap & verbatim integrity
  for (let i = 0; i < out.candidates.length; i++) {
    const c = out.candidates[i]!;
    assert.equal(text.slice(c.startOffset, c.endOffset), c.quote);
    if (i > 0) {
      assert.ok(c.startOffset >= out.candidates[i - 1]!.endOffset);
    }
    if (c.category === NcertHighlightCategory.PREDICTION_2027) {
      assert.equal(c.evidence.evidenceLabel, "HIGH_RELEVANCE_EVIDENCE_LIMITED");
      assert.equal(c.expectedQuestions?.[0]?.sourceType, "AI_GENERATED_PREDICTION");
    }
  }
});

test("computeTextHash is deterministic and upload/complete triggers automated highlight batch", () => {
  assert.equal(computeTextHash("  hello world  "), computeTextHash("hello world"));

  const uploadComplete = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/ncert/upload/complete/route.ts"),
    "utf8"
  );
  assert.ok(uploadComplete.includes("runHighlightBatch"));

  const overviewRoute = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/ncert/highlights/overview/route.ts"),
    "utf8"
  );
  assert.ok(overviewRoute.includes("runHighlightBackfill"));
});
