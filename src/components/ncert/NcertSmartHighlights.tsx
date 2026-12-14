"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type HighlightCategory = "PYQ_ASKED" | "PREDICTION_2027" | "CORE_CONCEPT" | "FIGURE_TABLE";

interface VerifiedPyqMatch {
  sourceId: string;
  provenance: string;
  exam: string;
  year: number;
  questionCode?: string;
  snippet: string;
  confidence: number;
}

interface ExpectedQuestionItem {
  stem: string;
  questionType: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  sourceType: "AI_GENERATED_PREDICTION";
  sourceQuote: string;
}

interface StudentHighlight {
  id: string;
  category: HighlightCategory;
  quote: string;
  startOffset: number;
  endOffset: number;
  importanceTier?: number;
  importanceScore?: number;
  why: string;
  pyqYears: number[];
  pyqMatches?: VerifiedPyqMatch[];
  evidenceLabel?: string | null;
  expectedQuestions?: ExpectedQuestionItem[];
}

interface HighlightsPayload {
  pageId: string;
  pageNumber: number;
  highlightStatus?: string;
  algorithmVersion?: string | null;
  extractedText: string;
  highlights: StudentHighlight[];
}

type Segment =
  | { kind: "text"; text: string }
  | { kind: "mark"; text: string; hl: StudentHighlight };

const CATEGORY_STYLE: Record<
  HighlightCategory,
  { mark: string; dot: string; label: string; badge: string }
> = {
  PYQ_ASKED: {
    mark: "bg-amber-200/75 hover:bg-amber-300/85 decoration-amber-500",
    dot: "bg-amber-500",
    label: "PYQ Verified",
    badge: "bg-amber-100 text-amber-800 border-amber-200",
  },
  PREDICTION_2027: {
    mark: "bg-violet-200/70 hover:bg-violet-300/80 decoration-violet-500",
    dot: "bg-violet-500",
    label: "Most Expected",
    badge: "bg-violet-100 text-violet-800 border-violet-200",
  },
  CORE_CONCEPT: {
    mark: "bg-emerald-200/65 hover:bg-emerald-300/75 decoration-emerald-500",
    dot: "bg-emerald-500",
    label: "NCERT Core",
    badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  FIGURE_TABLE: {
    mark: "bg-sky-200/70 hover:bg-sky-300/80 decoration-sky-500",
    dot: "bg-sky-500",
    label: "Figure / Table",
    badge: "bg-sky-100 text-sky-800 border-sky-200",
  },
};

function resolveSpans(text: string, highlights: StudentHighlight[]) {
  const resolved: Array<{ start: number; end: number; hl: StudentHighlight }> = [];
  for (const hl of highlights) {
    let start = hl.startOffset;
    let end = hl.endOffset;
    if (!(start >= 0 && end <= text.length && text.slice(start, end) === hl.quote)) {
      const idx = text.indexOf(hl.quote);
      if (idx === -1) continue;
      start = idx;
      end = idx + hl.quote.length;
    }
    resolved.push({ start, end, hl });
  }
  resolved.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: typeof resolved = [];
  let lastEnd = -1;
  for (const r of resolved) {
    if (r.start < lastEnd) continue;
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
  const [showExpectedIdx, setShowExpectedIdx] = useState<Record<string, number | null>>({});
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
    const c: Record<HighlightCategory, number> = {
      PYQ_ASKED: 0,
      PREDICTION_2027: 0,
      CORE_CONCEPT: 0,
      FIGURE_TABLE: 0,
    };
    data?.highlights.forEach((h) => {
      if (c[h.category] !== undefined) c[h.category] += 1;
    });
    return c;
  }, [data]);

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-white">
      {/* Legend */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-600">
        {(Object.keys(CATEGORY_STYLE) as HighlightCategory[]).map((cat) => (
          <span key={cat} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLE[cat].dot}`} />
            {CATEGORY_STYLE[cat].label} ({counts[cat]})
          </span>
        ))}
        <span className="ml-auto text-slate-400">Tap a highlight for PYQs & expected Qs</span>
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
              No exam highlights published for this page yet.
            </div>
            <article className="whitespace-pre-wrap text-sm leading-7 text-slate-800">
              {data.extractedText}
            </article>
          </>
        ) : (
          <article className="whitespace-pre-wrap text-sm leading-7 text-slate-800">
            {segments.map((seg, i) => {
              if (seg.kind === "text") return <span key={i}>{seg.text}</span>;
              const style = CATEGORY_STYLE[seg.hl.category] || CATEGORY_STYLE.CORE_CONCEPT;
              const isOpen = openId === seg.hl.id;
              const expected = seg.hl.expectedQuestions?.[0];
              const chosenOpt = showExpectedIdx[seg.hl.id] ?? null;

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
                      className="absolute left-0 top-full z-20 mt-1 block w-80 max-w-[88vw] rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xl"
                    >
                      <span className="mb-1.5 flex items-center justify-between gap-2">
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ${style.badge}`}>
                          <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                          {style.label}
                        </span>
                        {seg.hl.evidenceLabel === "HIGH_RELEVANCE_EVIDENCE_LIMITED" && (
                          <span className="text-[10px] font-medium text-slate-500">
                            Evidence Limited
                          </span>
                        )}
                      </span>

                      {seg.hl.why && (
                        <span className="block leading-relaxed text-slate-700">{seg.hl.why}</span>
                      )}

                      {seg.hl.pyqMatches && seg.hl.pyqMatches.length > 0 ? (
                        <span className="mt-2 block rounded-lg border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-950">
                          <span className="block font-bold">
                            Verified PYQ ({seg.hl.pyqMatches[0]!.exam} {seg.hl.pyqYears.join(", ")})
                          </span>
                          <span className="mt-0.5 block line-clamp-2 text-amber-900">
                            {seg.hl.pyqMatches[0]!.snippet}
                          </span>
                        </span>
                      ) : seg.hl.pyqYears.length > 0 ? (
                        <span className="mt-1.5 block text-[11px] font-semibold text-amber-700">
                          Verified PYQ years: {seg.hl.pyqYears.join(", ")}
                        </span>
                      ) : null}

                      {expected && (
                        <span className="mt-2.5 block rounded-lg border border-violet-200 bg-violet-50/60 p-2.5 text-[11px]">
                          <span className="mb-1 inline-block rounded bg-violet-200/80 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-violet-900">
                            AI Prediction — Not a Historical PYQ
                          </span>
                          <span className="block font-semibold text-slate-800 whitespace-pre-line">
                            {expected.stem}
                          </span>
                          <span className="mt-1.5 block space-y-1">
                            {expected.options.map((opt, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowExpectedIdx((prev) => ({ ...prev, [seg.hl.id]: idx }));
                                }}
                                className={`block w-full rounded border px-2 py-1 text-left transition ${
                                  chosenOpt === null
                                    ? "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                                    : idx === expected.correctIndex
                                      ? "border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold"
                                      : chosenOpt === idx
                                        ? "border-rose-300 bg-rose-50 text-rose-800"
                                        : "border-slate-200 bg-white text-slate-500"
                                }`}
                              >
                                {String.fromCharCode(65 + idx)}. {opt}
                              </button>
                            ))}
                          </span>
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
