"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getPusherClient } from "@/lib/realtime/pusher-client";
import {
  ncertHighlightJobChannel,
  NCERT_HIGHLIGHT_EVENTS,
  type NcertHighlightProgress,
} from "@/lib/ai-ncert-highlights/channel";

type Category = "PYQ_ASKED" | "PREDICTION_2027";
type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED";

interface ReviewHighlight {
  id: string;
  category: Category;
  quote: string;
  startOffset: number;
  endOffset: number;
  confidence: number;
  evidenceJson: { sourceIds?: string[]; pyqYears?: number[]; why?: string };
  provider?: string | null;
  model?: string | null;
}

interface ReviewPage {
  pageId: string;
  pageNumber: number;
  extractedText: string;
  highlights: ReviewHighlight[];
}

interface ReviewData {
  document: {
    id: string;
    subjectName: string;
    chapterTitle: string;
    chapterNumber: number;
    className: string;
  };
  status: ReviewStatus;
  counts: Record<ReviewStatus, number>;
  latestJob: {
    jobId: string;
    status: string;
    totalPages: number;
    processedPages: number;
    highlightsCreated: number;
    finishedAt: string | null;
  } | null;
  pages: ReviewPage[];
}

const CAT: Record<Category, { chip: string; mark: string; label: string }> = {
  PYQ_ASKED: {
    chip: "bg-amber-100 text-amber-800 border-amber-200",
    mark: "bg-amber-200/80 text-amber-950",
    label: "Asked in PYQs",
  },
  PREDICTION_2027: {
    chip: "bg-violet-100 text-violet-800 border-violet-200",
    mark: "bg-violet-200/80 text-violet-950",
    label: "Predicted · NEET 2027",
  },
};

/** Render the quote in context: a little text before/after, with the span marked. */
function QuoteInContext({ page, h }: { page: ReviewPage; h: ReviewHighlight }) {
  const text = page.extractedText || "";
  let start = h.startOffset;
  let end = h.endOffset;
  if (text.slice(start, end) !== h.quote) {
    const idx = h.quote ? text.indexOf(h.quote) : -1;
    if (idx >= 0) {
      start = idx;
      end = idx + h.quote.length;
    } else {
      // Offsets drifted and the quote is gone — show the stored quote alone.
      return <span className={`rounded px-0.5 ${CAT[h.category].mark}`}>{h.quote}</span>;
    }
  }
  const before = text.slice(Math.max(0, start - 90), start);
  const after = text.slice(end, end + 90);
  return (
    <span className="leading-relaxed text-slate-700">
      <span className="text-slate-400">…{before}</span>
      <span className={`rounded px-0.5 font-medium ${CAT[h.category].mark}`}>
        {text.slice(start, end)}
      </span>
      <span className="text-slate-400">{after}…</span>
    </span>
  );
}

export function HighlightReviewClient({
  documentId,
  canGenerate,
  canReview,
}: {
  documentId: string;
  canGenerate: boolean;
  canReview: boolean;
}) {
  const [data, setData] = useState<ReviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<ReviewStatus>("PENDING");
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<NcertHighlightProgress | null>(null);
  const [acting, setActing] = useState<Record<string, boolean>>({});

  const load = useCallback(
    async (s: ReviewStatus) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/team/ncert/documents/${documentId}/highlights?status=${s}`
        );
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || "Failed to load");
        setData(json.data);
      } catch (err: any) {
        toast.error(err.message || "Could not load highlights");
      } finally {
        setLoading(false);
      }
    },
    [documentId]
  );

  useEffect(() => {
    load(status);
  }, [load, status]);

  // Live progress while a batch run is active.
  useEffect(() => {
    if (!generating) return;
    const client = getPusherClient();
    const channel = client.subscribe(ncertHighlightJobChannel(documentId));
    const handler = (p: NcertHighlightProgress) => {
      setProgress(p);
      if (p.status === "COMPLETED" || p.status === "PARTIAL" || p.status === "FAILED") {
        setGenerating(false);
        load(status);
        if (p.status === "FAILED") toast.error("Highlight generation failed. See job status.");
        else
          toast.success(
            `Generated ${p.highlightsCreated} highlight${p.highlightsCreated === 1 ? "" : "s"} across ${p.processedPages} page${p.processedPages === 1 ? "" : "s"}.`
          );
      }
    };
    channel.bind(NCERT_HIGHLIGHT_EVENTS.PROGRESS, handler);
    return () => {
      channel.unbind(NCERT_HIGHLIGHT_EVENTS.PROGRESS, handler);
      client.unsubscribe(ncertHighlightJobChannel(documentId));
    };
  }, [generating, documentId, status, load]);

  const startGeneration = async () => {
    setGenerating(true);
    setProgress(null);
    try {
      const res = await fetch(`/api/team/ncert/documents/${documentId}/highlights/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Could not start generation");
      }
      toast.info(`Analysing ${json.data.totalPages} pages… highlights will appear as a review queue.`);
    } catch (err: any) {
      setGenerating(false);
      toast.error(err.message || "Could not start generation");
    }
  };

  const review = async (highlightId: string, action: "APPROVE" | "REJECT") => {
    setActing((a) => ({ ...a, [highlightId]: true }));
    try {
      const res = await fetch(`/api/team/ncert/highlights/${highlightId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Review failed");
      // Remove the reviewed highlight from the current (status) view.
      setData((d) => {
        if (!d) return d;
        const pages = d.pages
          .map((p) => ({ ...p, highlights: p.highlights.filter((h) => h.id !== highlightId) }))
          .filter((p) => p.highlights.length > 0);
        const delta = action === "APPROVE" ? "APPROVED" : "REJECTED";
        return {
          ...d,
          pages,
          counts: {
            ...d.counts,
            [status]: Math.max(0, d.counts[status] - 1),
            [delta]: (d.counts[delta as ReviewStatus] ?? 0) + 1,
          },
        };
      });
    } catch (err: any) {
      toast.error(err.message || "Review failed");
    } finally {
      setActing((a) => ({ ...a, [highlightId]: false }));
    }
  };

  const pct =
    progress && progress.totalPages > 0
      ? Math.round((progress.processedPages / progress.totalPages) * 100)
      : 0;

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/team/ncert/highlights"
            className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"
          >
            <span className="material-symbols-outlined text-sm">arrow_back</span>
            All documents
          </Link>
          <h1 className="text-lg font-bold text-slate-900">
            {data ? `${data.document.subjectName} · Ch ${data.document.chapterNumber}: ${data.document.chapterTitle}` : "NCERT Highlights"}
          </h1>
          {data && (
            <p className="text-xs text-slate-500">{data.document.className} · Highlight review queue</p>
          )}
        </div>

        {canGenerate && (
          <button
            type="button"
            disabled={generating}
            onClick={startGeneration}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
          >
            {generating ? (
              <>
                <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                Generating…
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-base">auto_awesome</span>
                Generate highlights
              </>
            )}
          </button>
        )}
      </div>

      {/* Live progress */}
      {generating && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>
              {progress
                ? `Processing page ${progress.processedPages} of ${progress.totalPages}…`
                : "Starting…"}
            </span>
            <span>{pct}%</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-emerald-100">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
          </div>
          {progress && (
            <p className="mt-1.5 text-[11px] text-emerald-700">
              {progress.highlightsCreated} highlights drafted so far
              {progress.failedPages > 0 ? ` · ${progress.failedPages} page(s) failed` : ""}
            </p>
          )}
        </div>
      )}

      {/* Status tabs */}
      <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold">
        {(["PENDING", "APPROVED", "REJECTED"] as ReviewStatus[]).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`flex-1 rounded-lg px-3 py-1.5 transition-colors ${
              status === s ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {s[0] + s.slice(1).toLowerCase()}
            {data ? ` (${data.counts[s] ?? 0})` : ""}
          </button>
        ))}
      </div>

      {/* List */}
      {loading ? (
        <div className="flex items-center gap-2 p-6 text-sm text-slate-400">
          <span className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-emerald-500 animate-spin" />
          Loading…
        </div>
      ) : !data || data.pages.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
          {status === "PENDING"
            ? canGenerate
              ? "No highlights awaiting review. Click “Generate highlights” to draft some."
              : "No highlights awaiting review yet."
            : `No ${status.toLowerCase()} highlights.`}
        </div>
      ) : (
        <div className="space-y-5">
          {data.pages.map((page) => (
            <div key={page.pageId} className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-4 py-2 text-xs font-bold text-slate-700">
                Page {page.pageNumber}
                <span className="ml-1 font-normal text-slate-400">
                  · {page.highlights.length} highlight{page.highlights.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {page.highlights.map((h) => (
                  <div key={h.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${CAT[h.category].chip}`}>
                        {CAT[h.category].label}
                      </span>
                      {(h.evidenceJson.pyqYears ?? []).map((y) => (
                        <span key={y} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                          {y}
                        </span>
                      ))}
                      <span className="ml-auto text-[10px] font-semibold text-slate-400">
                        conf {(h.confidence * 100).toFixed(0)}%
                        {h.provider ? ` · ${h.provider}` : ""}
                      </span>
                    </div>

                    <div className="rounded-lg bg-slate-50 p-2.5 text-xs">
                      <QuoteInContext page={page} h={h} />
                    </div>

                    {h.evidenceJson.why && (
                      <p className="text-xs italic text-slate-600">“{h.evidenceJson.why}”</p>
                    )}

                    {canReview && status === "PENDING" && (
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          disabled={acting[h.id]}
                          onClick={() => review(h.id, "APPROVE")}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">check</span>
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={acting[h.id]}
                          onClick={() => review(h.id, "REJECT")}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">close</span>
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default HighlightReviewClient;
