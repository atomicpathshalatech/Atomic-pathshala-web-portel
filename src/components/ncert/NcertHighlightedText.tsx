"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Student-facing NCERT Smart Reader highlight overlay.
 *
 * Renders the page's extractedText with APPROVED highlights painted in two
 * colours — PYQ_ASKED (already asked in a past paper) and PREDICTION_2027
 * (predicted high-yield for NEET 2027) — and an evidence popover (which PYQ
 * years / why). It fetches only APPROVED, sanitized highlights; it never sees
 * PENDING/REJECTED rows or any provider / budget internals.
 */

type HighlightCategory = "PYQ_ASKED" | "PREDICTION_2027";

interface StudentHighlight {
  id: string;
  category: HighlightCategory;
  quote: string;
  startOffset: number;
  endOffset: number;
  evidence: {
    pyqYears: number[];
    why: string;
    citationCount: number;
  };
}

interface Segment {
  text: string;
  highlight: StudentHighlight | null;
}

const CATEGORY_STYLES: Record<
  HighlightCategory,
  { mark: string; dot: string; label: string }
> = {
  PYQ_ASKED: {
    mark: "bg-amber-200/70 hover:bg-amber-300/80 border-b-2 border-amber-500 text-amber-950",
    dot: "bg-amber-500",
    label: "Asked in PYQs",
  },
  PREDICTION_2027: {
    mark: "bg-violet-200/70 hover:bg-violet-300/80 border-b-2 border-violet-500 text-violet-950",
    dot: "bg-violet-500",
    label: "Predicted for NEET 2027",
  },
};

/**
 * Re-locate a highlight's span in the (possibly re-extracted) text. Trust the
 * stored offsets only if the slice still equals the quote; otherwise fall back
 * to searching for the verbatim quote so the highlight survives offset drift.
 */
function resolveRange(text: string, h: StudentHighlight): [number, number] | null {
  if (
    h.startOffset >= 0 &&
    h.endOffset <= text.length &&
    text.slice(h.startOffset, h.endOffset) === h.quote
  ) {
    return [h.startOffset, h.endOffset];
  }
  const idx = h.quote ? text.indexOf(h.quote) : -1;
  if (idx === -1) return null;
  return [idx, idx + h.quote.length];
}

function buildSegments(text: string, highlights: StudentHighlight[]): Segment[] {
  const ranges: Array<{ start: number; end: number; h: StudentHighlight }> = [];
  for (const h of highlights) {
    const r = resolveRange(text, h);
    if (!r) continue;
    ranges.push({ start: r[0], end: r[1], h });
  }
  // Sort by start; drop any range that overlaps one already accepted so the
  // rendering stays a clean non-overlapping sequence.
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const accepted: typeof ranges = [];
  let lastEnd = -1;
  for (const r of ranges) {
    if (r.start < lastEnd) continue;
    accepted.push(r);
    lastEnd = r.end;
  }

  const segments: Segment[] = [];
  let cursor = 0;
  for (const r of accepted) {
    if (r.start > cursor) segments.push({ text: text.slice(cursor, r.start), highlight: null });
    segments.push({ text: text.slice(r.start, r.end), highlight: r.h });
    cursor = r.end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), highlight: null });
  return segments;
}

export function NcertHighlightedText({
  documentId,
  pageNumber,
  extractedText,
}: {
  documentId: string;
  pageNumber: number;
  extractedText: string;
}) {
  const [highlights, setHighlights] = useState<StudentHighlight[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<{ h: StudentHighlight; x: number; y: number } | null>(
    null
  );
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSelected(null);
    fetch(`/api/ncert/chapter/${documentId}/page/${pageNumber}/highlights`)
      .then((r) => (r.ok ? r.json() : { highlights: [] }))
      .then((data) => {
        if (active) setHighlights(Array.isArray(data.highlights) ? data.highlights : []);
      })
      .catch(() => {
        if (active) setHighlights([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [documentId, pageNumber]);

  // Dismiss the popover on any outside click / scroll.
  useEffect(() => {
    if (!selected) return;
    const close = () => setSelected(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [selected]);

  const segments = useMemo(
    () => buildSegments(extractedText || "", highlights),
    [extractedText, highlights]
  );

  const counts = useMemo(() => {
    let pyq = 0;
    let pred = 0;
    for (const h of highlights) {
      if (h.category === "PYQ_ASKED") pyq += 1;
      else pred += 1;
    }
    return { pyq, pred };
  }, [highlights]);

  const openPopover = (e: React.MouseEvent, h: StudentHighlight) => {
    const box = containerRef.current?.getBoundingClientRect();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setSelected({
      h,
      x: rect.left - (box?.left ?? 0),
      y: rect.bottom - (box?.top ?? 0) + 6,
    });
  };

  return (
    <div className="flex flex-col h-full">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-slate-200 bg-white px-1 pb-2.5 text-[11px] font-semibold text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLES.PYQ_ASKED.dot}`} />
          Asked in PYQs ({counts.pyq})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLES.PREDICTION_2027.dot}`} />
          Predicted for NEET 2027 ({counts.pred})
        </span>
      </div>

      <div ref={containerRef} className="relative flex-1 overflow-y-auto p-1 pt-3">
        {loading ? (
          <div className="flex items-center gap-2 p-4 text-xs text-slate-400">
            <span className="h-3.5 w-3.5 rounded-full border-2 border-slate-300 border-t-emerald-500 animate-spin" />
            Loading smart highlights…
          </div>
        ) : highlights.length === 0 ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
            {extractedText || "No text available for this page."}
          </p>
        ) : (
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
            {segments.map((seg, i) =>
              seg.highlight ? (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openPopover(e, seg.highlight!);
                  }}
                  className={`rounded-sm px-0.5 font-medium transition-colors cursor-pointer ${
                    CATEGORY_STYLES[seg.highlight.category].mark
                  }`}
                  title={CATEGORY_STYLES[seg.highlight.category].label}
                >
                  {seg.text}
                </button>
              ) : (
                <span key={i}>{seg.text}</span>
              )
            )}
          </p>
        )}

        {/* Evidence popover */}
        {selected && (
          <div
            className="absolute z-20 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-xl"
            style={{
              left: Math.max(4, Math.min(selected.x, (containerRef.current?.clientWidth ?? 300) - 260)),
              top: selected.y,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700">
                <span className={`h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLES[selected.h.category].dot}`} />
                {CATEGORY_STYLES[selected.h.category].label}
              </span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-slate-400 hover:text-slate-600"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            {selected.h.evidence.pyqYears.length > 0 && (
              <div className="flex flex-wrap gap-1 pb-2">
                {selected.h.evidence.pyqYears.map((y) => (
                  <span
                    key={y}
                    className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
                  >
                    {y}
                  </span>
                ))}
              </div>
            )}

            {selected.h.evidence.why ? (
              <p className="text-xs leading-relaxed text-slate-600">{selected.h.evidence.why}</p>
            ) : (
              <p className="text-xs italic text-slate-400">
                {selected.h.category === "PYQ_ASKED"
                  ? "This line maps to a past-year question."
                  : "Predicted high-yield for the next exam."}
              </p>
            )}

            {selected.h.category === "PYQ_ASKED" && selected.h.evidence.citationCount > 0 && (
              <p className="pt-1.5 text-[10px] font-semibold text-slate-400">
                {selected.h.evidence.citationCount} past-year question
                {selected.h.evidence.citationCount > 1 ? "s" : ""} cited
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default NcertHighlightedText;
