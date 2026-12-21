"use client";

import React, { useEffect, useState, useCallback } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import {
  ArrowLeft,
  BookOpen,
  Download,
  FileText,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

function renderMathHtml(input?: string | null): string {
  if (!input) return "";
  const escape = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const blocks = input.split(/(\$\$[\s\S]+?\$\$)/g);
  return blocks
    .map((part) => {
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        try {
          return katex.renderToString(part.slice(2, -2).trim(), {
            displayMode: true,
            throwOnError: false,
          });
        } catch {
          return escape(part);
        }
      }
      const inlines = part.split(/(\$[^$\n]+?\$)/g);
      return inlines
        .map((sub) => {
          if (sub.startsWith("$") && sub.endsWith("$") && sub.length > 2) {
            try {
              return katex.renderToString(sub.slice(1, -1).trim(), {
                displayMode: false,
                throwOnError: false,
              });
            } catch {
              return escape(sub);
            }
          }
          return escape(sub).replace(/\n/g, "<br/>");
        })
        .join("");
    })
    .join("");
}

function MathText({ text, className = "" }: { text?: string | null; className?: string }) {
  if (!text) return null;
  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: renderMathHtml(text) }}
    />
  );
}

export function StudentPyqExplorer() {
  const [papers, setPapers] = useState<any[]>([]);
  const [filters, setFilters] = useState<{
    boards: any[];
    classes: any[];
    subjects: any[];
    years: number[];
    mediums: string[];
  }>({ boards: [], classes: [], subjects: [], years: [], mediums: [] });

  const [boardFilter, setBoardFilter] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [mediumFilter, setMediumFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [activePaper, setActivePaper] = useState<any | null>(null);
  const [loadingPaper, setLoadingPaper] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (boardFilter) qs.set("board", boardFilter);
      if (classFilter) qs.set("class", classFilter);
      if (subjectFilter) qs.set("subject", subjectFilter);
      if (yearFilter) qs.set("year", yearFilter);
      if (mediumFilter) qs.set("medium", mediumFilter);

      const res = await fetch(`/api/board-exam/pyq?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setPapers(data.papers || []);
        if (data.filters) setFilters(data.filters);
      }
    } finally {
      setLoading(false);
    }
  }, [boardFilter, classFilter, subjectFilter, yearFilter, mediumFilter]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const openPaper = async (paperId: string) => {
    setLoadingPaper(true);
    setDownloadError(null);
    try {
      const res = await fetch(`/api/board-exam/pyq?paperId=${paperId}`);
      const data = await res.json();
      if (res.ok && data.paper) setActivePaper(data.paper);
    } finally {
      setLoadingPaper(false);
    }
  };

  const downloadPdf = async (paperId: string, filenameHint: string) => {
    setDownloadingId(paperId);
    setDownloadError(null);
    try {
      const res = await fetch(`/api/board-exam/pyq/${paperId}/pdf`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `PDF download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filenameHint;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setDownloadError(err?.message || "Could not download PDF. Please try again.");
    } finally {
      setDownloadingId(null);
    }
  };

  if (loadingPaper) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-blue-600" />
        <p className="mt-2 text-xs text-slate-500">Loading complete Bihar Board paper...</p>
      </div>
    );
  }

  if (activePaper) {
    const sp = activePaper.sourcePaper;
    const instructions: any[] = Array.isArray(sp.instructionsJson) ? sp.instructionsJson : [];
    const sectionsMeta: any[] = Array.isArray(sp.sectionsMetaJson) ? sp.sectionsMetaJson : [];
    const questions: any[] = Array.isArray(sp.questions) ? sp.questions : [];

    const bySection = new Map<string, any[]>();
    for (const q of questions) {
      const arr = bySection.get(q.sectionCode) || [];
      arr.push(q);
      bySection.set(q.sectionCode, arr);
    }
    const sectionOrder =
      sectionsMeta.length > 0 ? sectionsMeta.map((s) => s.code) : Array.from(bySection.keys());

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActivePaper(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All PYQs
            </button>
            <div>
              <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                Authentic Historical PYQ — Reproduction
              </span>
              <h2 className="mt-1 text-base font-extrabold text-slate-900 dark:text-white">
                {sp.title}
              </h2>
              <p className="text-xs text-slate-500">
                {activePaper.board.name} · {sp.examination} · {sp.timeAllowed} · Full Marks: {sp.fullMarks}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={downloadingId === activePaper.id}
            onClick={() =>
              void downloadPdf(
                activePaper.id,
                `BSEB_Class12_${activePaper.boardSubject.name.replace(/[^a-zA-Z0-9]+/g, "_")}_${activePaper.year}_Set${
                  activePaper.setCode || "A"
                }.pdf`
              )
            }
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
          >
            {downloadingId === activePaper.id ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {downloadingId === activePaper.id ? "Generating PDF..." : "Download PDF"}
          </button>
        </div>

        {downloadError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {downloadError}
          </div>
        )}

        {instructions.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-slate-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-slate-200">
            <div className="font-bold mb-2">General Instructions / सामान्य निर्देश:</div>
            <ol className="list-decimal pl-5 space-y-1.5">
              {instructions.map((ins, i) => (
                <li key={i}>
                  {ins.hi && <div className="font-medium"><MathText text={ins.hi} /></div>}
                  {ins.en && <div className="text-slate-600 dark:text-slate-300"><MathText text={ins.en} /></div>}
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="space-y-6">
          {sectionOrder.map((code) => {
            const meta = sectionsMeta.find((s) => s.code === code) || {};
            const qs = bySection.get(code) || [];
            if (qs.length === 0) return null;
            return (
              <div
                key={code}
                className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="border-b border-slate-200 pb-3 mb-4 dark:border-slate-800">
                  {meta.titleHi && (
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      <MathText text={meta.titleHi} />
                    </h3>
                  )}
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    <MathText text={meta.titleEn || code} />
                  </h4>
                  {meta.instructionHi && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      <MathText text={meta.instructionHi} />
                    </p>
                  )}
                  {meta.instructionEn && (
                    <p className="text-xs text-slate-500">
                      <MathText text={meta.instructionEn} />
                    </p>
                  )}
                </div>

                <div className="space-y-4">
                  {qs.map((q) => (
                    <div
                      key={q.id}
                      className="rounded-xl border border-slate-100 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/40"
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white mb-1.5">
                        <span>Question {q.questionNumber}</span>
                        <span className="text-slate-500">
                          {q.marksBreakdown || `${q.marks} Mark${q.marks > 1 ? "s" : ""}`}
                        </span>
                      </div>

                      {q.passageHi && (
                        <div className="mb-2 rounded-lg bg-white p-2.5 text-xs border border-slate-200 dark:bg-slate-900 dark:border-slate-700">
                          <MathText text={q.passageHi} />
                        </div>
                      )}
                      {q.passageEn && (
                        <div className="mb-2 rounded-lg bg-white p-2.5 text-xs border border-slate-200 dark:bg-slate-900 dark:border-slate-700">
                          <MathText text={q.passageEn} />
                        </div>
                      )}

                      {q.textHi && (
                        <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                          <MathText text={q.textHi} />
                        </div>
                      )}
                      {q.textEn && (
                        <div className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed mt-0.5">
                          <MathText text={q.textEn} />
                        </div>
                      )}

                      {Array.isArray(q.options) && q.options.length > 0 && (
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          {q.options.map((o: any) => (
                            <div
                              key={o.id}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                            >
                              <span className="font-bold mr-1.5">({o.label})</span>
                              {o.textHi && <MathText text={o.textHi} />}
                              {o.textHi && o.textEn ? " / " : ""}
                              {o.textEn && <MathText text={o.textEn} />}
                            </div>
                          ))}
                        </div>
                      )}

                      {Array.isArray(q.subPartsJson) && q.subPartsJson.length > 0 && (
                        <div className="mt-2 space-y-1.5 pl-3 border-l-2 border-slate-300 text-xs">
                          {q.subPartsJson.map((sub: any, idx: number) => (
                            <div key={idx}>
                              <span className="font-bold">({sub.label}) </span>
                              {sub.textHi && <MathText text={sub.textHi} />}
                              {sub.textEn && <MathText text={sub.textEn} />}
                            </div>
                          ))}
                        </div>
                      )}

                      {Array.isArray(q.choicesJson) && q.choicesJson.length > 0 && (
                        <div className="mt-2 space-y-1.5 pl-3 border-l-2 border-slate-300 text-xs">
                          {q.choicesJson.map((c: any, idx: number) => (
                            <div key={idx}>
                              <span className="font-bold">({c.label}) </span>
                              {c.textHi && <MathText text={c.textHi} />}
                              {c.textHi && c.textEn ? " / " : ""}
                              {c.textEn && <MathText text={c.textEn} />}
                            </div>
                          ))}
                        </div>
                      )}

                      {q.orAlternativeJson && (
                        <div className="mt-2.5 rounded-lg border border-dashed border-slate-300 bg-white/80 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900/60">
                          <div className="font-bold text-slate-500 mb-1">OR / अथवा</div>
                          {q.orAlternativeJson.textHi && <MathText text={q.orAlternativeJson.textHi} />}
                          {q.orAlternativeJson.textEn && <MathText text={q.orAlternativeJson.textEn} />}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Filters */}
      {downloadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
          {downloadError}
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <select
          value={boardFilter}
          onChange={(e) => setBoardFilter(e.target.value)}
          className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Boards</option>
          {filters.boards.map((b) => (
            <option key={b.code} value={b.code}>
              {b.shortName}
            </option>
          ))}
        </select>

        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Classes</option>
          {filters.classes.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
          className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Subjects</option>
          {filters.subjects.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Years</option>
          {filters.years.map((y) => (
            <option key={y} value={String(y)}>
              {y}
            </option>
          ))}
        </select>

        <select
          value={mediumFilter}
          onChange={(e) => setMediumFilter(e.target.value)}
          className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Mediums</option>
          {filters.mediums.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {/* Papers Grid */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-blue-600" />
          <p className="mt-2 text-xs text-slate-500">Loading Bihar Board previous year papers...</p>
        </div>
      ) : papers.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
          <AlertCircle className="mx-auto h-5 w-5 text-slate-400 mb-2" />
          No published previous year papers match the selected filters.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {papers.map((p) => (
            <div
              key={p.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                    {p.board.shortName} · {p.year}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    {p.sourcePaper.extractedTotalQuestions} Qs · {p.medium}
                  </span>
                </div>

                <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                  {p.boardSubject.name} — {p.boardClass.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Set {p.setCode || "A"} · Code {p.sourcePaper.subjectCode} · {p.sourcePaper.fullMarks} Marks
                </p>
              </div>

              <div className="mt-4 flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => openPaper(p.id)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Open Paper
                </button>
                <button
                  type="button"
                  disabled={downloadingId === p.id}
                  onClick={() =>
                    void downloadPdf(
                      p.id,
                      `BSEB_Class12_${p.boardSubject.name.replace(/[^a-zA-Z0-9]+/g, "_")}_${p.year}_Set${p.setCode || "A"}.pdf`
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {downloadingId === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  {downloadingId === p.id ? "PDF..." : "PDF"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
