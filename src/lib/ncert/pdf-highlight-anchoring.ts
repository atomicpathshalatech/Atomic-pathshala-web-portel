export type HighlightCategory = "PYQ_ASKED" | "PREDICTION_2027" | "CORE_CONCEPT" | "FIGURE_TABLE";

export interface PdfTextItemLike {
  str: string;
  transform: number[]; // [a, b, c, d, tx, ty]
  width: number;
  height: number;
}

export interface PdfViewportLike {
  width: number;
  height: number;
  transform: number[]; // [a, b, c, d, tx, ty]
}

export interface NormalizedRect {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface AnchoredHighlightResult {
  rects: NormalizedRect[];
  anchored: boolean;
  reason?: string;
}

export const HIGHLIGHT_CATEGORY_META: Record<
  HighlightCategory,
  {
    label: string;
    fillRgba: string;
    hoverRgba: string;
    borderRgba: string;
    dotClass: string;
    badgeClass: string;
  }
> = {
  PYQ_ASKED: {
    label: "PYQ Verified",
    fillRgba: "rgba(245, 158, 11, 0.30)",
    hoverRgba: "rgba(245, 158, 11, 0.45)",
    borderRgba: "rgba(217, 119, 6, 0.75)",
    dotClass: "bg-amber-500",
    badgeClass: "bg-amber-100 text-amber-900 border-amber-300",
  },
  PREDICTION_2027: {
    label: "Most Expected",
    fillRgba: "rgba(139, 92, 246, 0.28)",
    hoverRgba: "rgba(139, 92, 246, 0.44)",
    borderRgba: "rgba(109, 40, 217, 0.75)",
    dotClass: "bg-violet-500",
    badgeClass: "bg-violet-100 text-violet-900 border-violet-300",
  },
  CORE_CONCEPT: {
    label: "NCERT Core",
    fillRgba: "rgba(16, 185, 129, 0.26)",
    hoverRgba: "rgba(16, 185, 129, 0.42)",
    borderRgba: "rgba(5, 150, 105, 0.72)",
    dotClass: "bg-emerald-500",
    badgeClass: "bg-emerald-100 text-emerald-900 border-emerald-300",
  },
  FIGURE_TABLE: {
    label: "Figure / Table",
    fillRgba: "rgba(14, 165, 233, 0.28)",
    hoverRgba: "rgba(14, 165, 233, 0.44)",
    borderRgba: "rgba(2, 132, 199, 0.75)",
    dotClass: "bg-sky-500",
    badgeClass: "bg-sky-100 text-sky-900 border-sky-300",
  },
};

export function isValidHighlightCategory(cat: unknown): cat is HighlightCategory {
  return (
    cat === "PYQ_ASKED" ||
    cat === "PREDICTION_2027" ||
    cat === "CORE_CONCEPT" ||
    cat === "FIGURE_TABLE"
  );
}

/** Multiply 2D affine matrix `vp` [a,b,c,d,e,f] by `tx` [a,b,c,d,e,f]. */
function multiplyTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0]! * m2[0]! + m1[2]! * m2[1]!,
    m1[1]! * m2[0]! + m1[3]! * m2[1]!,
    m1[0]! * m2[2]! + m1[2]! * m2[3]!,
    m1[1]! * m2[2]! + m1[3]! * m2[3]!,
    m1[0]! * m2[4]! + m1[2]! * m2[5]! + m1[4]!,
    m1[1]! * m2[4]! + m1[3]! * m2[5]! + m1[5]!,
  ];
}

export function normalizeForPdfMatch(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\u00AD/g, "") // soft hyphen
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export interface IndexedPdfBox {
  normText: string;
  startChar: number;
  endChar: number;
  rect: NormalizedRect;
}

/**
 * Converts PDF.js textContent.items + unscaled viewport into deduplicated,
 * normalized [0..100]% bounding boxes indexed by character range in a single
 * normalized page string.
 */
export function buildPdfTextIndex(
  items: PdfTextItemLike[],
  viewport: PdfViewportLike
): { fullNormText: string; boxes: IndexedPdfBox[] } {
  const boxes: IndexedPdfBox[] = [];
  const seenKeys = new Set<string>();
  const parts: string[] = [];
  let cursor = 0;

  for (const item of items) {
    const rawStr = typeof item?.str === "string" ? item.str : "";
    const normStr = normalizeForPdfMatch(rawStr);
    if (!normStr || !Array.isArray(item.transform) || item.transform.length < 6) continue;

    const tx = multiplyTransform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2]!, tx[3]!) || Math.abs(item.height) || 10;
    const width = Math.max(4, Math.abs(item.width || 0));
    const left = tx[4]!;
    // tx[5] is baseline in viewport coords (y-down); top is baseline - fontHeight * 0.85
    const top = tx[5]! - fontHeight * 0.85;

    // Deduplicate fake-bold / shadow duplicate PDF text items at the exact same spot
    const dedupKey = `${Math.round(left / 2)}_${Math.round(top / 2)}_${normStr}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const leftPct = Math.max(0, Math.min(100, (left / viewport.width) * 100));
    const topPct = Math.max(0, Math.min(100, (top / viewport.height) * 100));
    const widthPct = Math.max(0.2, Math.min(100 - leftPct, (width / viewport.width) * 100));
    const heightPct = Math.max(0.6, Math.min(100 - topPct, ((fontHeight * 1.15) / viewport.height) * 100));

    if (parts.length > 0) {
      parts.push(" ");
      cursor += 1;
    }

    const startChar = cursor;
    parts.push(normStr);
    cursor += normStr.length;

    boxes.push({
      normText: normStr,
      startChar,
      endChar: cursor,
      rect: { leftPct, topPct, widthPct, heightPct },
    });
  }

  return { fullNormText: parts.join(""), boxes };
}

/** Merge rects that sit on the same horizontal line into clean highlighter bands. */
export function mergeLineRects(rects: NormalizedRect[]): NormalizedRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.topPct - b.topPct || a.leftPct - b.leftPct);
  const merged: NormalizedRect[] = [];

  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.topPct - r.topPct) <= Math.max(0.8, prev.heightPct * 0.55) &&
      r.leftPct <= prev.leftPct + prev.widthPct + 2.5
    ) {
      const right = Math.max(prev.leftPct + prev.widthPct, r.leftPct + r.widthPct);
      const bottom = Math.max(prev.topPct + prev.heightPct, r.topPct + r.heightPct);
      prev.leftPct = Math.min(prev.leftPct, r.leftPct);
      prev.topPct = Math.min(prev.topPct, r.topPct);
      prev.widthPct = right - prev.leftPct;
      prev.heightPct = bottom - prev.topPct;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

/**
 * Anchors a highlight quote to exact normalized PDF bounding rectangles.
 * Uses exact normalized match first, then falls back to prefix/suffix anchor
 * windowing so minor OCR/ligature differences never break valid highlights.
 */
export function anchorHighlightToPdfIndex(
  quote: string,
  index: { fullNormText: string; boxes: IndexedPdfBox[] }
): AnchoredHighlightResult {
  const normQuote = normalizeForPdfMatch(quote);
  if (!normQuote || normQuote.length < 8 || index.boxes.length === 0) {
    return { rects: [], anchored: false, reason: "Empty quote or empty PDF text layer" };
  }

  const hayLower = index.fullNormText.toLowerCase();
  const needleLower = normQuote.toLowerCase();

  let matchStart = hayLower.indexOf(needleLower);
  let matchEnd = matchStart !== -1 ? matchStart + needleLower.length : -1;

  // Fallback 1: Match leading + trailing anchor windows (handles ligatures / split hyphenation)
  if (matchStart === -1 && needleLower.length >= 24) {
    const words = needleLower.split(" ").filter((w) => w.length >= 2);
    if (words.length >= 4) {
      const head = words.slice(0, Math.min(4, words.length)).join(" ");
      const headIdx = hayLower.indexOf(head);
      if (headIdx !== -1) {
        const tail = words.slice(-Math.min(3, words.length)).join(" ");
        const searchWindow = hayLower.slice(headIdx, headIdx + needleLower.length + 80);
        const tailRel = searchWindow.indexOf(tail);
        matchStart = headIdx;
        matchEnd =
          tailRel !== -1
            ? headIdx + tailRel + tail.length
            : Math.min(hayLower.length, headIdx + needleLower.length);
      }
    }
  }

  // Fallback 2: Figure/Table short anchor (e.g. "Fig. 10.3" or "Table 2.1")
  if (matchStart === -1) {
    const figMatch = needleLower.match(/\b(?:fig\.?|figure|table)\s*\d+(?:\.\d+)?/i);
    if (figMatch) {
      const figIdx = hayLower.indexOf(figMatch[0].toLowerCase());
      if (figIdx !== -1) {
        matchStart = figIdx;
        matchEnd = Math.min(hayLower.length, figIdx + Math.min(120, needleLower.length));
      }
    }
  }

  if (matchStart === -1 || matchEnd <= matchStart) {
    return { rects: [], anchored: false, reason: "Quote not found in PDF text layer" };
  }

  const matchedBoxes = index.boxes.filter(
    (b) => b.endChar > matchStart && b.startChar < matchEnd
  );
  if (matchedBoxes.length === 0) {
    return { rects: [], anchored: false, reason: "No bounding boxes overlapped matched range" };
  }

  return {
    rects: mergeLineRects(matchedBoxes.map((b) => b.rect)),
    anchored: true,
  };
}
