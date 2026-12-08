"use client";

import React, { useEffect, useState } from "react";
import { Eye, FileDown, History, X } from "lucide-react";
import { useScreenProtectionSurface } from "@/components/providers/ScreenProtectionProvider";

export interface PdfTopicOption {
  id: string;
  title: string;
  topicNumber?: string | null;
}

export interface PdfChapterOption {
  id: string;
  title: string;
  chapterNumber: number;
}

export interface SelectionBankPdfModalProps {
  isOpen: boolean;
  onClose: () => void;
  subjectId: string;
  subjectName: string;
  chapterId?: string;
  chapterTitle?: string;
  chapters?: PdfChapterOption[];
  topics?: PdfTopicOption[];
  selectedEntryIds?: string[];
}

export function SelectionBankPdfModal({
  isOpen,
  onClose,
  subjectId,
  subjectName,
  chapterId,
  chapterTitle,
  chapters = [],
  topics = [],
  selectedEntryIds = [],
}: SelectionBankPdfModalProps) {
  useScreenProtectionSurface("selection-bank-pdf-modal", "pdfNotesViewer", isOpen);
  const [tab, setTab] = useState<"config" | "history">("config");
  const [language, setLanguage] = useState<"EN" | "HI" | "BOTH">("BOTH");
  const [mode, setMode] = useState<
    "questions_only" | "questions_answers" | "questions_solutions" | "questions_answers_solutions"
  >("questions_answers_solutions");
  const [ordering, setOrdering] = useState<"ORIGINAL" | "QUESTION_ID" | "RANDOM_WITHIN_TOPIC">("ORIGINAL");
  const [includeReferences, setIncludeReferences] = useState(true);
  const [includeUnverified, setIncludeUnverified] = useState(false);
  const [selectedChapterIds, setSelectedChapterIds] = useState<string[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>([]);
  const [onlySelectedEntries, setOnlySelectedEntries] = useState(selectedEntryIds.length > 0);

  const [previewStats, setPreviewStats] = useState<any>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    setOnlySelectedEntries(selectedEntryIds.length > 0);
  }, [selectedEntryIds.length]);

  const buildUrl = (previewType?: "html" | "stats") => {
    const params = new URLSearchParams();
    params.set("subjectId", subjectId);
    if (chapterId) {
      params.set("chapterId", chapterId);
    } else if (selectedChapterIds.length > 0) {
      params.set("chapterIds", selectedChapterIds.join(","));
    }
    if (selectedTopicIds.length > 0) params.set("topicIds", selectedTopicIds.join(","));
    if (onlySelectedEntries && selectedEntryIds.length > 0) {
      params.set("entryIds", selectedEntryIds.join(","));
    }
    params.set("language", language);
    params.set("mode", mode);
    params.set("ordering", ordering);
    params.set("includeReferences", String(includeReferences));
    params.set("includeUnverified", String(includeUnverified));
    if (previewType) params.set("preview", previewType);
    return `/api/selection-bank/pdf?${params.toString()}`;
  };

  useEffect(() => {
    if (!isOpen || tab !== "config") return;
    let cancelled = false;
    setLoadingStats(true);
    fetch(buildUrl("stats"))
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d.stats) setPreviewStats(d.stats);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingStats(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, tab, subjectId, chapterId, selectedChapterIds, selectedTopicIds, onlySelectedEntries, language, mode, ordering, includeReferences, includeUnverified]);

  useEffect(() => {
    if (!isOpen || tab !== "history") return;
    setLoadingHistory(true);
    fetch(`/api/selection-bank/pdf/history?subjectId=${subjectId}`)
      .then((r) => r.json())
      .then((d) => setHistoryList(d.history || []))
      .catch(() => {})
      .finally(() => setLoadingHistory(false));
  }, [isOpen, tab, subjectId]);

  if (!isOpen) return null;

  const toggleItem = (id: string, list: string[], setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const buildHistoryUrl = (h: any) => {
    const cfg = h.configJson || {};
    const params = new URLSearchParams();
    params.set("subjectId", cfg.subjectId || h.subjectId);
    if (Array.isArray(cfg.chapterIds) && cfg.chapterIds.length > 0) {
      params.set("chapterIds", cfg.chapterIds.join(","));
    }
    if (Array.isArray(cfg.topicIds) && cfg.topicIds.length > 0) {
      params.set("topicIds", cfg.topicIds.join(","));
    }
    params.set("language", cfg.language || h.language || "BOTH");
    params.set("mode", cfg.mode || h.contentMode || "questions_answers");
    params.set("ordering", cfg.ordering || h.orderingMode || "ORIGINAL");
    params.set("includeReferences", String(cfg.includeReferences ?? h.includeReferences ?? true));
    params.set("includeUnverified", String(cfg.includeUnverified ?? h.includeUnverified ?? false));
    return `/api/selection-bank/pdf?${params.toString()}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Atomic Selection Bank PDF Generator
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {subjectName} {chapterTitle ? `→ ${chapterTitle}` : "(Subject-wise / Multi-Chapter)"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setTab("config")}
            className={`rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
              tab === "config"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-500"
            }`}
          >
            Configure &amp; Preview PDF
          </button>
          <button
            type="button"
            onClick={() => setTab("history")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
              tab === "history"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-500"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Export History
          </button>
        </div>

        {tab === "config" ? (
          <>
            {/* Language */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Language
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: "EN", label: "English" },
                  { value: "HI", label: "Hindi (हिन्दी)" },
                  { value: "BOTH", label: "Hindi + English" },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setLanguage(opt.value as any)}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer ${
                      language === opt.value
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Content Mode */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                PDF Content
              </label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { value: "questions_only", label: "Questions Only" },
                  { value: "questions_answers", label: "Q + Answer Key" },
                  { value: "questions_solutions", label: "Q + Solutions" },
                  { value: "questions_answers_solutions", label: "Q + Key + Solutions" },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setMode(opt.value as any)}
                    className={`rounded-xl border px-2.5 py-2 text-[11px] font-bold transition cursor-pointer ${
                      mode === opt.value
                        ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                        : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Ordering within each topic */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Question Ordering (Within Each Topic)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: "ORIGINAL", label: "Original Order" },
                  { value: "QUESTION_ID", label: "By Question ID" },
                  { value: "RANDOM_WITHIN_TOPIC", label: "Random (Per Topic)" },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setOrdering(opt.value as any)}
                    className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition cursor-pointer ${
                      ordering === opt.value
                        ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Multi-Chapter selection (when opened at Subject level) */}
            {!chapterId && chapters.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Chapters ({selectedChapterIds.length === 0 ? "All Chapters" : `${selectedChapterIds.length} Selected`})
                  </label>
                  {selectedChapterIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedChapterIds([])}
                      className="text-[11px] font-semibold text-blue-600 hover:underline"
                    >
                      All Chapters
                    </button>
                  )}
                </div>
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
                  {chapters.map((c) => (
                    <label
                      key={c.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={selectedChapterIds.includes(c.id)}
                        onChange={() => toggleItem(c.id, selectedChapterIds, setSelectedChapterIds)}
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      <span className="text-slate-700 dark:text-slate-200">
                        Ch. {c.chapterNumber}: {c.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Topics filter (when inside a chapter) */}
            {topics.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Topics ({selectedTopicIds.length === 0 ? "All Topics" : `${selectedTopicIds.length} Selected`})
                  </label>
                  {selectedTopicIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedTopicIds([])}
                      className="text-[11px] font-semibold text-blue-600 hover:underline"
                    >
                      Select All
                    </button>
                  )}
                </div>
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
                  {topics.map((t) => (
                    <label
                      key={t.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={selectedTopicIds.includes(t.id)}
                        onChange={() => toggleItem(t.id, selectedTopicIds, setSelectedTopicIds)}
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      <span className="text-slate-700 dark:text-slate-200">
                        {t.topicNumber ? `${t.topicNumber} ` : ""}
                        {t.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Options */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/40">
              {selectedEntryIds.length > 0 && (
                <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
                  <span>Export Only Selected Questions ({selectedEntryIds.length})</span>
                  <input
                    type="checkbox"
                    checked={onlySelectedEntries}
                    onChange={(e) => setOnlySelectedEntries(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                </label>
              )}
              <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
                <span>Include Question References / Source Metadata</span>
                <input
                  type="checkbox"
                  checked={includeReferences}
                  onChange={(e) => setIncludeReferences(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
                <span>Include Draft / Pending Questions (Admin Override)</span>
                <input
                  type="checkbox"
                  checked={includeUnverified}
                  onChange={(e) => setIncludeUnverified(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600"
                />
              </label>
            </div>

            {/* Live PDF Preview Summary (Screen 8) */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <div className="font-bold text-emerald-800 dark:text-emerald-300 mb-1">
                PDF Export Preview
              </div>
              {loadingStats ? (
                <p className="text-slate-500">Calculating selection...</p>
              ) : previewStats ? (
                <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-700 dark:text-slate-200">
                  <div>Subject: <strong>{previewStats.subjectName}</strong></div>
                  <div>Chapters: <strong>{previewStats.chapterCount}</strong></div>
                  <div>Active Topics: <strong>{previewStats.topicCount}</strong></div>
                  <div>
                    Questions: <strong>{previewStats.totalQuestions}</strong> ({previewStats.verifiedCount} verified)
                  </div>
                </div>
              ) : null}
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <a
                href={buildUrl("html")}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Eye className="h-3.5 w-3.5" />
                Preview Print HTML
              </a>
              <a
                href={buildUrl()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-500"
              >
                <FileDown className="h-4 w-4" />
                Download PDF
              </a>
            </div>
          </>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {loadingHistory ? (
              <p className="py-8 text-center text-xs text-slate-500">Loading PDF history...</p>
            ) : historyList.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No PDFs generated for this subject yet.</p>
            ) : (
              historyList.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{h.pdfName}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {h.chapterNames} · {h.questionCount} Qs · {h.language}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      By {h.generatedByName || "Team"} · {new Date(h.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <a
                    href={buildHistoryUrl(h)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 shrink-0"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Download
                  </a>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
