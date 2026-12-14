"use client";

import React, { useMemo, useState } from "react";
import {
  HIGHLIGHT_CATEGORY_META,
  isValidHighlightCategory,
  type HighlightCategory,
  type NormalizedRect,
} from "@/lib/ncert/pdf-highlight-anchoring";

export interface PdfOverlayHighlightItem {
  id: string;
  category: string;
  quote: string;
  why: string;
  pyqYears: number[];
  pyqMatches?: Array<{
    sourceId: string;
    provenance: string;
    exam: string;
    year: number;
    questionCode?: string;
    snippet: string;
    confidence: number;
  }>;
  evidenceLabel?: string | null;
  expectedQuestions?: Array<{
    stem: string;
    questionType: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    sourceType: "AI_GENERATED_PREDICTION";
    sourceQuote: string;
  }>;
  rects: NormalizedRect[];
  anchored: boolean;
}

const ORDERED_CATEGORIES: HighlightCategory[] = [
  "PYQ_ASKED",
  "PREDICTION_2027",
  "CORE_CONCEPT",
  "FIGURE_TABLE",
];

export function NcertHighlightCategoryBar({
  items,
  visibleCategories,
  onToggleCategory,
  loading,
}: {
  items: PdfOverlayHighlightItem[];
  visibleCategories: Record<HighlightCategory, boolean>;
  onToggleCategory: (cat: HighlightCategory) => void;
  loading: boolean;
}) {
  const counts = useMemo(() => {
    const c: Record<HighlightCategory, number> = {
      PYQ_ASKED: 0,
      PREDICTION_2027: 0,
      CORE_CONCEPT: 0,
      FIGURE_TABLE: 0,
    };
    for (const it of items) {
      if (isValidHighlightCategory(it.category)) {
        c[it.category] += 1;
      }
    }
    return c;
  }, [items]);

  const unanchoredCount = useMemo(
    () => items.filter((i) => !i.anchored && isValidHighlightCategory(i.category)).length,
    [items]
  );

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-[11px]">
      {ORDERED_CATEGORIES.map((cat) => {
        const meta = HIGHLIGHT_CATEGORY_META[cat];
        const active = visibleCategories[cat];
        return (
          <button
            key={cat}
            type="button"
            onClick={() => onToggleCategory(cat)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-semibold transition ${
              active
                ? "border-slate-600 bg-slate-800 text-slate-100"
                : "border-slate-800 bg-slate-950/60 text-slate-500 opacity-60"
            }`}
            title={`Toggle ${meta.label} highlights`}
          >
            <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
            <span>{meta.label}</span>
            <span className="font-mono text-[10px] opacity-80">({counts[cat]})</span>
          </button>
        );
      })}
      <span className="ml-auto text-[10px] text-slate-400">
        {loading
          ? "Anchoring highlights…"
          : unanchoredCount > 0
            ? `${unanchoredCount} unanchored`
            : "Click any highlight on PDF"}
      </span>
    </div>
  );
}

export function NcertPdfHighlightOverlay({
  items,
  visibleCategories,
  openId,
  onSelectId,
}: {
  items: PdfOverlayHighlightItem[];
  visibleCategories: Record<HighlightCategory, boolean>;
  openId: string | null;
  onSelectId: (id: string | null) => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [chosenOpt, setChosenOpt] = useState<Record<string, number | null>>({});

  const visibleItems = useMemo(
    () =>
      items.filter(
        (it) =>
          it.anchored &&
          it.rects.length > 0 &&
          isValidHighlightCategory(it.category) &&
          visibleCategories[it.category]
      ),
    [items, visibleCategories]
  );

  const openItem = useMemo(
    () => visibleItems.find((i) => i.id === openId) || null,
    [visibleItems, openId]
  );

  if (visibleItems.length === 0) return null;

  const anchorRect = openItem?.rects[0];

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {visibleItems.map((hl) => {
        const cat = hl.category as HighlightCategory;
        const meta = HIGHLIGHT_CATEGORY_META[cat];
        const isActive = hoveredId === hl.id || openId === hl.id;

        return hl.rects.map((r, idx) => (
          <button
            key={`${hl.id}-${idx}`}
            type="button"
            aria-label={`${meta.label}: ${hl.quote.slice(0, 60)}`}
            onMouseEnter={() => setHoveredId(hl.id)}
            onMouseLeave={() => setHoveredId((prev) => (prev === hl.id ? null : prev))}
            onClick={(e) => {
              e.stopPropagation();
              onSelectId(openId === hl.id ? null : hl.id);
            }}
            className="pointer-events-auto absolute cursor-pointer rounded-[2px] transition-colors focus:outline-none focus:ring-1 focus:ring-white/80"
            style={{
              left: `${r.leftPct}%`,
              top: `${r.topPct}%`,
              width: `${r.widthPct}%`,
              height: `${r.heightPct}%`,
              backgroundColor: isActive ? meta.hoverRgba : meta.fillRgba,
              borderBottom: `2px solid ${meta.borderRgba}`,
            }}
          />
        ));
      })}

      {openItem && anchorRect && isValidHighlightCategory(openItem.category) && (
        <div
          role="dialog"
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute z-30 w-80 max-w-[86vw] rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-800 shadow-2xl"
          style={{
            left: `${Math.min(60, Math.max(2, anchorRect.leftPct))}%`,
            top:
              anchorRect.topPct > 65
                ? `${Math.max(4, anchorRect.topPct - 34)}%`
                : `${Math.min(82, anchorRect.topPct + anchorRect.heightPct + 1)}%`,
          }}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                HIGHLIGHT_CATEGORY_META[openItem.category].badgeClass
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  HIGHLIGHT_CATEGORY_META[openItem.category].dotClass
                }`}
              />
              {HIGHLIGHT_CATEGORY_META[openItem.category].label}
            </span>
            <button
              type="button"
              onClick={() => onSelectId(null)}
              className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              ✕
            </button>
          </div>

          {openItem.evidenceLabel === "HIGH_RELEVANCE_EVIDENCE_LIMITED" && (
            <div className="mb-1 text-[10px] font-semibold text-slate-500">
              High Exam Relevance — Evidence Limited
            </div>
          )}

          {openItem.why && <p className="leading-relaxed text-slate-700">{openItem.why}</p>}

          {openItem.pyqMatches && openItem.pyqMatches.length > 0 ? (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/80 p-2 text-[11px] text-amber-950">
              <div className="font-bold">
                Verified PYQ ({openItem.pyqMatches[0]!.exam} {openItem.pyqYears.join(", ")})
              </div>
              <div className="mt-0.5 line-clamp-2 text-amber-900">
                {openItem.pyqMatches[0]!.snippet}
              </div>
            </div>
          ) : openItem.pyqYears.length > 0 ? (
            <div className="mt-1.5 text-[11px] font-semibold text-amber-700">
              Verified PYQ years: {openItem.pyqYears.join(", ")}
            </div>
          ) : null}

          {openItem.expectedQuestions?.[0] && (
            <div className="mt-2.5 rounded-lg border border-violet-200 bg-violet-50/70 p-2.5 text-[11px]">
              <span className="mb-1 inline-block rounded bg-violet-200/80 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-violet-900">
                AI Prediction — Not a Historical PYQ
              </span>
              <div className="whitespace-pre-line font-semibold text-slate-800">
                {openItem.expectedQuestions[0].stem}
              </div>
              <div className="mt-1.5 space-y-1">
                {openItem.expectedQuestions[0].options.map((opt, idx) => {
                  const chosen = chosenOpt[openItem.id] ?? null;
                  const correctIdx = openItem.expectedQuestions![0]!.correctIndex;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() =>
                        setChosenOpt((prev) => ({ ...prev, [openItem.id]: idx }))
                      }
                      className={`block w-full rounded border px-2 py-1 text-left transition ${
                        chosen === null
                          ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          : idx === correctIdx
                            ? "border-emerald-400 bg-emerald-50 font-semibold text-emerald-900"
                            : chosen === idx
                              ? "border-rose-300 bg-rose-50 text-rose-800"
                              : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}. {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
