"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

interface DocOption {
  id: string;
  className: string;
  subjectName: string;
  chapterTitle: string;
  chapterNumber: number;
  language: string;
  totalPages: number;
  pageRecordsCount: number;
}

interface ReviewHighlight {
  id: string;
  pageNumber: number;
  category: "PYQ_ASKED" | "PREDICTION_2027" | "CORE_CONCEPT" | "FIGURE_TABLE";
  quote: string;
  confidence: number;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED";
  evidence: { why: string; pyqYears: number[]; sourceIds: string[] };
}

interface OverviewSummary {
  algorithmVersion: string;
  summary: {
    totalDocs: number;
    processedDocs: number;
    pendingDocs: number;
    failedDocs: number;
    totalPages: number;
    coveredPages: number;
    coveragePct: number;
    totalHighlights: number;
    byCategory: {
      PYQ_ASKED: number;
      PREDICTION_2027: number;
      CORE_CONCEPT: number;
      FIGURE_TABLE: number;
    };
  };
}

const CATEGORY_LABEL: Record<string, string> = {
  PYQ_ASKED: "PYQ Verified",
  PREDICTION_2027: "Most Expected",
  CORE_CONCEPT: "NCERT Core",
  FIGURE_TABLE: "Figure / Table",
};
const CATEGORY_CLASS: Record<string, string> = {
  PYQ_ASKED: "bg-amber-100 text-amber-800 border-amber-200",
  PREDICTION_2027: "bg-violet-100 text-violet-800 border-violet-200",
  CORE_CONCEPT: "bg-emerald-100 text-emerald-800 border-emerald-200",
  FIGURE_TABLE: "bg-sky-100 text-sky-800 border-sky-200",
};

export default function HighlightsReviewClient({
  canGenerate,
  canReview,
}: {
  canGenerate: boolean;
  canReview: boolean;
}) {
  const [docs, setDocs] = useState<DocOption[]>([]);
  const [docId, setDocId] = useState<string>("");
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"PENDING" | "APPROVED" | "REJECTED" | "ALL">("PENDING");
  const [highlights, setHighlights] = useState<ReviewHighlight[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [backfilling, setBackfilling] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/team/ncert/highlights/overview");
      const json = await res.json();
      if (res.ok && json.success) setOverview(json.data);
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/team/ncert/documents?status=READY");
        const data = await res.json();
        if (!alive) return;
        setDocs(Array.isArray(data.documents) ? data.documents : []);
      } catch {
        if (alive) toast.error("Failed to load NCERT documents");
      } finally {
        if (alive) setLoadingDocs(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const loadQueue = useCallback(async () => {
    if (!docId || !canReview) return;
    setLoadingQueue(true);
    try {
      const res = await fetch(
        `/api/team/ncert/documents/${docId}/highlights?status=${statusFilter}`
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to load queue");
      setHighlights(json.data.highlights);
      setCounts(json.data.counts || {});
    } catch (e: any) {
      toast.error(e.message || "Failed to load review queue");
    } finally {
      setLoadingQueue(false);
    }
  }, [docId, statusFilter, canReview]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleGenerate = async () => {
    if (!docId) {
      toast.error("Pick a document first");
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch(`/api/team/ncert/documents/${docId}/highlights/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Generation failed");
      }
      const s = json.data;
      toast.success(
        `Done: ${s.highlightsCreated} highlights across ${s.processedPages} pages (${s.skippedPages} skipped, ${s.failedPages} failed).`
      );
      await loadQueue();
    } catch (e: any) {
      toast.error(e.message || "Generation failed");
    } finally {
      setGenerating(false);
    }
  };

  const decide = async (id: string, action: "APPROVE" | "REJECT") => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/team/ncert/highlights/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Update failed");
      // Drop the row from the current view when the filter no longer matches.
      if (statusFilter !== "ALL") {
        setHighlights((prev) => prev.filter((h) => h.id !== id));
      } else {
        setHighlights((prev) =>
          prev.map((h) => (h.id === id ? { ...h, reviewStatus: json.data.reviewStatus } : h))
        );
      }
      toast.success(action === "APPROVE" ? "Approved" : "Rejected");
    } catch (e: any) {
      toast.error(e.message || "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const selectedDoc = useMemo(() => docs.find((d) => d.id === docId), [docs, docId]);

  const handleBackfill = async () => {
    setBackfilling(true);
    try {
      const res = await fetch("/api/team/ncert/highlights/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limitDocs: 10, useAi: false }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Backfill failed");
      const d = json.data;
      toast.success(
        `Backfill complete: ${d.totalHighlightsCreated} highlights across ${d.documentsProcessed} chapters (${d.totalPagesProcessed} pages).`
      );
      await loadOverview();
      await loadQueue();
    } catch (e: any) {
      toast.error(e.message || "Backfill failed");
    } finally {
      setBackfilling(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">NCERT Exam Intelligence & Smart Highlights</h1>
          <p className="text-xs text-slate-500">
            Automated hybrid engine: PYQ Verified · Most Expected · NCERT Core · Figure/Table. High-confidence highlights auto-publish to students.
          </p>
        </div>
        {canGenerate && (
          <button
            type="button"
            onClick={handleBackfill}
            disabled={backfilling}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-sm">bolt</span>
            {backfilling ? "Running Auto-Backfill…" : "Run Auto-Backfill (Pending Chapters)"}
          </button>
        )}
      </div>

      {overview && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-semibold text-slate-500">Coverage</div>
            <div className="mt-1 text-xl font-black text-slate-900">{overview.summary.coveragePct}%</div>
            <div className="text-[10px] text-slate-400">
              {overview.summary.coveredPages}/{overview.summary.totalPages} pages · {overview.summary.processedDocs}/{overview.summary.totalDocs} docs
            </div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
            <div className="text-[11px] font-semibold text-amber-700">PYQ Verified</div>
            <div className="mt-1 text-xl font-black text-amber-900">{overview.summary.byCategory.PYQ_ASKED}</div>
            <div className="text-[10px] text-amber-700">Tier 1 · DB-matched</div>
          </div>
          <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-3">
            <div className="text-[11px] font-semibold text-violet-700">Most Expected</div>
            <div className="mt-1 text-xl font-black text-violet-900">{overview.summary.byCategory.PREDICTION_2027}</div>
            <div className="text-[10px] text-violet-700">Tier 2 · Predictions</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <div className="text-[11px] font-semibold text-emerald-700">NCERT Core</div>
            <div className="mt-1 text-xl font-black text-emerald-900">{overview.summary.byCategory.CORE_CONCEPT}</div>
            <div className="text-[10px] text-emerald-700">Tier 3 · Essential facts</div>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3">
            <div className="text-[11px] font-semibold text-sky-700">Figure / Table</div>
            <div className="mt-1 text-xl font-black text-sky-900">{overview.summary.byCategory.FIGURE_TABLE}</div>
            <div className="text-[10px] text-sky-700">{overview.algorithmVersion}</div>
          </div>
        </div>
      )}

      {/* Document picker + generate */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <label className="block text-xs font-semibold text-slate-700">NCERT Document</label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={docId}
            onChange={(e) => setDocId(e.target.value)}
            disabled={loadingDocs}
            className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            <option value="">{loadingDocs ? "Loading documents…" : "— Select a chapter —"}</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>
                Class {d.className} · {d.subjectName} · Ch {d.chapterNumber}: {d.chapterTitle} (
                {d.language === "HINDI" ? "हिंदी" : "English"}, {d.pageRecordsCount}p)
              </option>
            ))}
          </select>
          {canGenerate && (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={!docId || generating}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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
        {selectedDoc && (
          <p className="text-[11px] text-slate-400">
            One AI pass runs per page. Large chapters can take a while; the page stays open until the
            run finishes.
          </p>
        )}
      </div>

      {/* Review queue */}
      {canReview ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(["PENDING", "APPROVED", "REJECTED", "ALL"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  statusFilter === s
                    ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {s}
                {counts[s] !== undefined ? ` (${counts[s]})` : ""}
              </button>
            ))}
            <button
              type="button"
              onClick={loadQueue}
              disabled={!docId || loadingQueue}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-sm">refresh</span>
              Refresh
            </button>
          </div>

          {!docId ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
              Select a document to review its highlights.
            </div>
          ) : loadingQueue ? (
            <div className="p-8 text-center text-xs text-slate-400">Loading…</div>
          ) : highlights.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
              No {statusFilter.toLowerCase()} highlights for this document.
            </div>
          ) : (
            <ul className="space-y-2.5">
              {highlights.map((h) => (
                <li
                  key={h.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className={`rounded border px-2 py-0.5 font-bold ${CATEGORY_CLASS[h.category]}`}>
                      {CATEGORY_LABEL[h.category]}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-600">
                      Page {h.pageNumber}
                    </span>
                    <span className="text-slate-400">
                      confidence {(h.confidence * 100).toFixed(0)}%
                    </span>
                    {h.evidence.pyqYears.length > 0 && (
                      <span className="text-slate-500">PYQ: {h.evidence.pyqYears.join(", ")}</span>
                    )}
                    {h.reviewStatus !== "PENDING" && (
                      <span
                        className={`ml-auto rounded px-2 py-0.5 font-bold ${
                          h.reviewStatus === "APPROVED"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {h.reviewStatus}
                      </span>
                    )}
                  </div>

                  <blockquote className="rounded-lg bg-slate-50 border border-slate-100 p-2.5 text-sm text-slate-800">
                    “{h.quote}”
                  </blockquote>

                  {h.evidence.why && (
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-slate-600">Why: </span>
                      {h.evidence.why}
                    </p>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyId === h.id || h.reviewStatus === "APPROVED"}
                      onClick={() => decide(h.id, "APPROVE")}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                    >
                      <span className="material-symbols-outlined text-sm">check</span>
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === h.id || h.reviewStatus === "REJECTED"}
                      onClick={() => decide(h.id, "REJECT")}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <span className="material-symbols-outlined text-sm">close</span>
                      Reject
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">
          You can generate highlights, but reviewing them needs the review permission.
        </div>
      )}
    </div>
  );
}
