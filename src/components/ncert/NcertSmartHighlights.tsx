"use client";

import { useEffect, useMemo, useRef, useState } from "react";

interface StudentHighlight {
  id: string;
  category: "PYQ_ASKED" | "PREDICTION_2027";
  quote: string;
  startOffset: number;
  endOffset: number;
  why: string;
  pyqYears: number[];
}

interface HighlightsPayload {
  pageId: string;
  pageNumber: number;
  extractedText: string;
  highlights: StudentHighlight[];
}

type Segment =
  | { kind: "text"; text: string }
  | { kind: "mark"; text: string; hl: StudentHighlight };

const CATEGORY_STYLE: Record<
  StudentHighlight["category"],
  { mark: string; dot: string; label: string }
> = {
  PYQ_ASKED: {
    mark: "bg-amber-200/70 hover:bg-amber-300/80 decoration-amber-500",
    dot: "bg-amber-400",
    label: "Asked in PYQ",
  },
  PREDICTION_2027: {
    mark: "bg-violet-200/70 hover:bg-violet-300/80 decoration-violet-500",
    dot: "bg-violet-400",
    label: "Predicted for NEET 2027",
  },
};

/**
 * Re-locate each highlight against the live page text. Offsets are the fast
 * path; if the text at [start,end) no longer equals the stored quote (e.g. the
 * page was re-extracted), fall back to the quote as a stable anchor. Drops any
 * span that can no longer be found, and sorts + de-overlaps what remains so the
 * segment builder never produces crossed ranges.
 */
function resolveSpans(text: string, highlights: StudentHighlight[]) {
  const resolved: Array<{ start: number; end: number; hl: StudentHighlight }> = [];
  for (const hl of highlights) {
    let start = hl.startOffset;
    let end = hl.endOffset;
    if (!(start >= 0 && end <= text.length && text.slice(start, end) === hl.quote)) {
      const idx = text.indexOf(hl.quote);
      if (idx === -1) continue; // anchor lost — skip rather than mis-highlight
      start = idx;
      end = idx + hl.quote.length;
    }
    resolved.push({ start, end, hl });
  }
  resolved.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: typeof resolved = [];
  let lastEnd = -1;
  for (const r of resolved) {
    if (r.start < lastEnd) continue; // drop overlaps; first (longer) wins
    out.push(r);
    lastEnd = r.end;
  }
  return out;
}

function buildSegments(text: string, highlights: StudentHighlight[]): Segment[] {
  const spans = resolveSpans(text, highlights);
  if (spans.length === 0) return [{ kind: "text", text }];
  const segs: Segment[] = [];
  let cursor = 0;
  for (const s of spans) {
    if (s.start > cursor) segs.push({ kind: "text", text: text.slice(cursor, s.start) });
    segs.push({ kind: "mark", text: text.slice(s.start, s.end), hl: s.hl });
    cursor = s.end;
  }
  if (cursor < text.length) segs.push({ kind: "text", text: text.slice(cursor) });
  return segs;
}

export function NcertSmartHighlights({
  documentId,
  pageNumber,
}: {
  documentId: string;
  pageNumber: number;
}) {
  const [data, setData] = useState<HighlightsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setOpenId(null);
    fetch(`/api/ncert/chapter/${documentId}/page/${pageNumber}/highlights`)
      .then(async (r) => {
        if (!r.ok) throw new Error("Could not load highlights");
        return r.json();
      })
      .then((json: HighlightsPayload) => {
        if (alive) setData(json);
      })
      .catch((e) => {
        if (alive) setError(e.message || "Could not load highlights");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [documentId, pageNumber]);

  // Dismiss the evidence popover on an outside click.
  useEffect(() => {
    if (!openId) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenId(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [openId]);

  const segments = useMemo(
    () => (data ? buildSegments(data.extractedText, data.highlights) : []),
    [data]
  );
  const counts = useMemo(() => {
    const c = { PYQ_ASKED: 0, PREDICTION_2027: 0 };
    data?.highlights.forEach((h) => {
      c[h.category] += 1;
    });
    return c;
  }, [data]);

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-white">
      {/* Legend */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLE.PYQ_ASKED.dot}`} />
          Asked in PYQ ({counts.PYQ_ASKED})
        </span>
        <span className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLE.PREDICTION_2027.dot}`} />
          Predicted 2027 ({counts.PREDICTION_2027})
        </span>
        <span className="ml-auto text-slate-400">Tap a highlight to see why</span>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            Loading smart highlights…
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            {error}
          </div>
        ) : !data || data.extractedText.trim().length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            No text available for this page.
          </div>
        ) : data.highlights.length === 0 ? (
          <>
            <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-500">
              No highlights published for this page yet.
            </div>
            <article className="whitespace-pre-wrap text-sm leading-7 text-slate-800">
              {data.extractedText}
            </article>
          </>
        ) : (
          <article className="whitespace-pre-wrap text-sm leading-7 text-slate-800">
            {segments.map((seg, i) => {
              if (seg.kind === "text") return <span key={i}>{seg.text}</span>;
              const style = CATEGORY_STYLE[seg.hl.category];
              const isOpen = openId === seg.hl.id;
              return (
                <span key={i} className="relative inline">
                  <mark
                    role="button"
                    tabIndex={0}
                    onClick={() => setOpenId(isOpen ? null : seg.hl.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setOpenId(isOpen ? null : seg.hl.id);
                      }
                    }}
                    className={`cursor-pointer rounded-sm px-0.5 text-slate-900 underline decoration-2 underline-offset-2 transition-colors ${style.mark}`}
                  >
                    {seg.text}
                  </mark>
                  {isOpen && (
                    <span
                      role="dialog"
                      className="absolute left-0 top-full z-20 mt-1 block w-72 max-w-[85vw] rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xl"
                    >
                      <span className="mb-1.5 flex items-center gap-1.5 font-bold text-slate-800">
                        <span className={`h-2.5 w-2.5 rounded-sm ${style.dot}`} />
                        {style.label}
                      </span>
                      {seg.hl.why && (
                        <span className="block leading-relaxed text-slate-600">{seg.hl.why}</span>
                      )}
                      {seg.hl.pyqYears.length > 0 && (
                        <span className="mt-1.5 block text-[11px] font-semibold text-slate-500">
                          PYQ years: {seg.hl.pyqYears.join(", ")}
                        </span>
                      )}
                    </span>
                  )}
                </span>
              );
            })}
          </article>
        )}
      </div>
    </div>
  );
}

export default NcertSmartHighlights;
