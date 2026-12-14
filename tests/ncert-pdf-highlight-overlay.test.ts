import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  anchorHighlightToPdfIndex,
  buildPdfTextIndex,
  HIGHLIGHT_CATEGORY_META,
  isValidHighlightCategory,
  mergeLineRects,
  type PdfTextItemLike,
  type PdfViewportLike,
} from "../src/lib/ncert/pdf-highlight-anchoring";

const MOCK_VIEWPORT: PdfViewportLike = {
  width: 600,
  height: 800,
  // Standard PDF.js unscaled viewport matrix (y-flip from PDF bottom-left to canvas top-left)
  transform: [1, 0, 0, -1, 0, 800],
};

test("buildPdfTextIndex deduplicates fake-bold PDF text items and computes normalized percentage rects", () => {
  const items: PdfTextItemLike[] = [
    // Duplicate bold shadow at virtually identical position
    { str: "Mitosis", transform: [1, 0, 0, 1, 60, 700], width: 45, height: 12 },
    { str: "Mitosis", transform: [1, 0, 0, 1, 60.5, 700], width: 45, height: 12 },
    { str: "is equational division.", transform: [1, 0, 0, 1, 112, 700], width: 140, height: 12 },
    { str: "Fig. 10.2 shows prophase.", transform: [1, 0, 0, 1, 60, 660], width: 160, height: 12 },
  ];

  const idx = buildPdfTextIndex(items, MOCK_VIEWPORT);
  // "Mitosis" must appear only once (no duplicate word concatenation)
  assert.equal(idx.fullNormText, "Mitosis is equational division. Fig. 10.2 shows prophase.");
  assert.equal(idx.boxes.length, 3);
  for (const b of idx.boxes) {
    assert.ok(b.rect.leftPct >= 0 && b.rect.leftPct <= 100);
    assert.ok(b.rect.topPct >= 0 && b.rect.topPct <= 100);
    assert.ok(b.rect.widthPct > 0 && b.rect.heightPct > 0);
  }
});

test("anchorHighlightToPdfIndex anchors exact quotes, merges same-line rects, and rejects missing quotes", () => {
  const items: PdfTextItemLike[] = [
    { str: "Crossing over occurs", transform: [1, 0, 0, 1, 60, 700], width: 120, height: 12 },
    { str: "during pachytene stage.", transform: [1, 0, 0, 1, 185, 700], width: 130, height: 12 },
    { str: "Fig. 10.3 illustrates chiasmata.", transform: [1, 0, 0, 1, 60, 640], width: 180, height: 12 },
  ];
  const idx = buildPdfTextIndex(items, MOCK_VIEWPORT);

  const exact = anchorHighlightToPdfIndex("Crossing over occurs during pachytene stage.", idx);
  assert.equal(exact.anchored, true);
  assert.equal(exact.rects.length, 1, "Contiguous items on the same line should merge into one band");

  const fig = anchorHighlightToPdfIndex("Fig. 10.3 shows chiasmata.", idx);
  assert.equal(fig.anchored, true, "Figure/Table caption anchor fallback should match Fig. 10.3");

  const missing = anchorHighlightToPdfIndex("This sentence does not exist anywhere on the PDF page.", idx);
  assert.equal(missing.anchored, false);
  assert.equal(missing.rects.length, 0);
});

test("mergeLineRects keeps separate lines distinct and merges same-line fragments", () => {
  const merged = mergeLineRects([
    { leftPct: 10, topPct: 20, widthPct: 15, heightPct: 2 },
    { leftPct: 26, topPct: 20.1, widthPct: 20, heightPct: 2 },
    { leftPct: 10, topPct: 25, widthPct: 30, heightPct: 2 },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]!.widthPct, 36);
});

test("All four highlight categories have distinct non-PYQ colors and unknown categories are rejected", () => {
  assert.equal(isValidHighlightCategory("PYQ_ASKED"), true);
  assert.equal(isValidHighlightCategory("PREDICTION_2027"), true);
  assert.equal(isValidHighlightCategory("CORE_CONCEPT"), true);
  assert.equal(isValidHighlightCategory("FIGURE_TABLE"), true);
  assert.equal(isValidHighlightCategory("UNKNOWN_CAT"), false);

  const fills = new Set(Object.values(HIGHLIGHT_CATEGORY_META).map((m) => m.fillRgba));
  assert.equal(fills.size, 4);
  assert.equal(HIGHLIGHT_CATEGORY_META.PYQ_ASKED.label, "PYQ Verified");
  assert.equal(HIGHLIGHT_CATEGORY_META.PREDICTION_2027.label, "Most Expected");
  assert.equal(HIGHLIGHT_CATEGORY_META.CORE_CONCEPT.label, "NCERT Core");
  assert.equal(HIGHLIGHT_CATEGORY_META.FIGURE_TABLE.label, "Figure / Table");
});

test("Original PDF viewer hosts highlight overlay and student reader never swaps PDF for extracted text", () => {
  const viewerSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ncert/NcertOriginalPageViewer.tsx"),
    "utf8"
  );
  assert.ok(viewerSrc.includes("NcertPdfHighlightOverlay"));
  assert.ok(viewerSrc.includes("NcertHighlightCategoryBar"));
  assert.ok(viewerSrc.includes("anchorHighlightToPdfIndex"));

  const readerPage = fs.readFileSync(
    path.join(process.cwd(), "src/app/(student)/practice/ncert/[documentId]/page.tsx"),
    "utf8"
  );
  assert.ok(!readerPage.includes("NcertSmartHighlights"), "Extracted-text reader must not replace PDF");
  assert.ok(readerPage.includes('showHighlights={leftView === "HIGHLIGHTS"}'));
});
