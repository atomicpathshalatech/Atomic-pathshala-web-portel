"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { FormulaText } from "@/components/test-portal/FormulaText";
import { CamDrawRenderer } from "@/components/camdraw/CamDrawRenderer";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import {
  buildDeckPlan,
  buildSlidePlan,
  DEFAULT_PPT_SETTINGS,
  generateQuestionsPdf,
  generateQuestionsPdfBlob,
  generateQuestionsPptx,
  validateSlidesBeforeExport,
  type CustomPageItem,
  type CustomPagePlacement,
  type PptExportSettings,
  type PptFontMode,
  type PptLanguageMode,
} from "@/lib/questions/question-ppt-generator";
import { parseQuestionBlocks } from "@/lib/questions/question-layout";

interface ExportHistoryEntry {
  id: string;
  exportedAt: string;
  userName: string;
  questionCount: number;
  slideCount: number;
  questionIds: string[];
  filename: string;
  status: "SUCCESS";
}

const HISTORY_KEY = "ap:question-ppt-export-history";

export function QuestionPptExporterClient({ userName }: { userName: string }) {
  const [rawInput, setRawInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [previewingPdf, setPreviewingPdf] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);

  const [questions, setQuestions] = useState<PptQuestionItem[]>([]);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [missingIds, setMissingIds] = useState<string[]>([]);
  const [duplicateIds, setDuplicateIds] = useState<string[]>([]);
  const [invalidIds, setInvalidIds] = useState<string[]>([]);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const [settings, setSettings] = useState<PptExportSettings>(DEFAULT_PPT_SETTINGS);
  const [customPages, setCustomPages] = useState<CustomPageItem[]>([]);
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [filename, setFilename] = useState("Atomic_Pathshala_Practice_Slides");
  const [previewSlideIdx, setPreviewSlideIdx] = useState(0);
  const [zoomPercent, setZoomPercent] = useState<75 | 100 | 125>(100);
  const [previewConfirmed, setPreviewConfirmed] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const [history, setHistory] = useState<ExportHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      if (raw) setHistory(JSON.parse(raw) as ExportHistoryEntry[]);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  const activeQuestions = useMemo(
    () => questions.filter((q) => !excludedIds.has(q.id)),
    [questions, excludedIds]
  );

  const questionSlides = useMemo(
    () => buildSlidePlan(activeQuestions, settings),
    [activeQuestions, settings]
  );

  const deck = useMemo(
    () => buildDeckPlan(activeQuestions, settings, customPages),
    [activeQuestions, settings, customPages]
  );

  const validation = useMemo(
    () => validateSlidesBeforeExport(questionSlides, customPages, settings),
    [questionSlides, customPages, settings]
  );

  useEffect(() => {
    if (previewSlideIdx >= deck.length && deck.length > 0) {
      setPreviewSlideIdx(deck.length - 1);
    } else if (deck.length === 0) {
      setPreviewSlideIdx(0);
    }
  }, [deck.length, previewSlideIdx]);

  const currentDeckSlide = deck[previewSlideIdx] ?? null;

  const addCustomPage = (placement: CustomPagePlacement) => {
    const id = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const defaults: Record<CustomPagePlacement, Partial<CustomPageItem>> = {
      FRONT: {
        title: "Atomic Pathshala Practice Paper",
        subtitle: "NEET / JEE Target Batch",
        examName: "NEET Practice Test",
        batchName: "Target 2026",
        subject: "Chemistry / Physics / Biology",
        dateLabel: new Date().toLocaleDateString("en-IN"),
        bodyText: "",
      },
      SECOND: {
        title: "General Instructions & Marking Scheme",
        subtitle: "Read carefully before attempting the questions",
        bodyText:
          "1. Each question carries +4 marks for correct answer and -1 mark for incorrect answer.\n2. All questions are compulsory.\n3. Use the Answer Key at the end for self-evaluation.",
      },
      LAST: {
        title: "Important Formulas & Notes",
        subtitle: "Quick revision sheet",
        bodyText: "Add key formulas, reaction summaries, or exam notes here.",
      },
    };
    const next: CustomPageItem = {
      id,
      placement,
      enabled: true,
      layoutMode: "DESIGNED",
      title: defaults[placement].title || "Custom Page",
      ...defaults[placement],
    };
    setCustomPages((prev) => [...prev, next]);
    setEditingPageId(id);
  };

  const duplicateCustomPage = (page: CustomPageItem) => {
    const id = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setCustomPages((prev) => [...prev, { ...page, id, title: `${page.title} (Copy)` }]);
  };

  const moveCustomPage = (id: string, dir: -1 | 1) => {
    setCustomPages((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx === -1) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      if (item) copy.splice(target, 0, item);
      return copy;
    });
  };

  const warningCount = useMemo(
    () => activeQuestions.filter((q) => q.warnings.length > 0).length,
    [activeQuestions]
  );

  const handleLookup = async (overrideInput?: string) => {
    const input = typeof overrideInput === "string" ? overrideInput : rawInput;
    if (!input.trim()) {
      toast.error("Please paste at least one Question ID.");
      return;
    }
    setLoading(true);
    setPreviewConfirmed(false);
    try {
      const res = await fetch("/api/team/questions/export-ppt/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawInput: input }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.error ?? "Failed to fetch questions.");
        return;
      }
      const d = json.data as {
        questions: PptQuestionItem[];
        missing: string[];
        duplicates: string[];
        invalid: string[];
      };
      setQuestions(d.questions);
      setExcludedIds(new Set());
      setMissingIds(d.missing);
      setDuplicateIds(d.duplicates);
      setInvalidIds(d.invalid);
      setHasLoadedOnce(true);
      setPreviewSlideIdx(0);

      if (d.questions.length === 0) {
        toast.warning("No matching questions found in the database.");
      } else {
        toast.success(`Loaded ${d.questions.length} question${d.questions.length === 1 ? "" : "s"} for PPT preview.`);
      }
    } catch {
      toast.error("Network error while fetching questions.");
    } finally {
      setLoading(false);
    }
  };

  const moveQuestion = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= questions.length || fromIdx === toIdx) return;
    setQuestions((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      if (moved) copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const removeQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
    setExcludedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const toggleExclude = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePreviewPdf = async () => {
    if (activeQuestions.length === 0) {
      toast.error("No active questions selected to preview.");
      return;
    }
    setPreviewingPdf(true);
    try {
      const { blob } = await generateQuestionsPdfBlob(
        activeQuestions,
        settings,
        filename,
        customPages
      );
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
      setPdfPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      console.error("PDF preview failed:", err);
      toast.error("Failed to render PDF preview.");
    } finally {
      setPreviewingPdf(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (activeQuestions.length === 0) {
      toast.error("No active questions selected to export.");
      return;
    }
    if (!previewConfirmed) {
      toast.warning("Please verify the slide preview and check the confirmation box before downloading.");
      return;
    }
    setExportingPdf(true);
    try {
      const result = await generateQuestionsPdf(
        activeQuestions,
        settings,
        filename,
        customPages
      );
      toast.success(`Downloaded ${result.filename} (${result.pageCount} pages)`);
    } catch (err) {
      console.error("PDF export failed:", err);
      toast.error("Failed to generate Practice PDF. Please retry.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadPpt = async () => {
    if (activeQuestions.length === 0) {
      toast.error("No active questions selected to export.");
      return;
    }
    if (!previewConfirmed) {
      toast.warning("Please verify the slide preview and check the confirmation box before downloading.");
      return;
    }
    setExporting(true);
    try {
      const result = await generateQuestionsPptx(
        activeQuestions,
        settings,
        filename,
        customPages
      );
      toast.success(`Downloaded ${result.filename} (${result.slideCount} slides)`);

      const entry: ExportHistoryEntry = {
        id: `${Date.now()}`,
        exportedAt: new Date().toISOString(),
        userName,
        questionCount: activeQuestions.length,
        slideCount: result.slideCount,
        questionIds: activeQuestions.map((q) => q.questionCode || q.id),
        filename: result.filename,
        status: "SUCCESS",
      };
      setHistory((prev) => {
        const next = [entry, ...prev].slice(0, 20);
        try {
          window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch (err) {
      console.error("PPT export failed:", err);
      toast.error("Failed to generate PowerPoint file. Please check images/structures and retry.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
      {/* Top Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
            <span className="material-symbols-outlined text-blue-600 text-2xl">slideshow</span>
            <span>Question ID to Classroom PPT</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Paste Question IDs, verify the 16:9 slide preview, and export ready-to-teach PowerPoint (.pptx) slides.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowHistory((v) => !v)}
          className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
        >
          <span className="material-symbols-outlined text-base">history</span>
          <span>Export History ({history.length})</span>
        </button>
      </div>

      {/* Export History Drawer/Panel */}
      {showHistory && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900 dark:text-white">Recent PPT Exports (This Browser)</h2>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="text-xs font-bold text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>
          {history.length === 0 ? (
            <p className="text-xs text-slate-500">No PPT exports recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {history.map((item) => (
                <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-slate-800 dark:text-slate-100 truncate">{item.filename}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(item.exportedAt).toLocaleString()} • {item.userName} • {item.questionCount} Qs ({item.slideCount} slides)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const joined = item.questionIds.join("\n");
                      setRawInput(joined);
                      setShowHistory(false);
                      void handleLookup(joined);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-bold text-[11px] hover:bg-blue-100 cursor-pointer"
                  >
                    Load &amp; Re-export
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (4 cols): Question ID Input + Validation + Sequence + Settings */}
        <div className="lg:col-span-4 space-y-5">
          {/* Step 1: ID Input */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <label htmlFor="ppt-qid-input" className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                1. Paste Question IDs
              </label>
              <span className="text-[10px] font-medium text-slate-400">Line, comma, or space separated</span>
            </div>

            <textarea
              id="ppt-qid-input"
              rows={6}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder={"QID-1021\nQID-1022\nQID-1023\n(or paste comma-separated IDs)"}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading || !rawInput.trim()}
                onClick={() => void handleLookup()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black shadow-sm transition disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <span className="material-symbols-outlined text-base">
                  {loading ? "hourglass_top" : "search"}
                </span>
                <span>{loading ? "Fetching Questions..." : "Fetch & Preview Slides"}</span>
              </button>
              {rawInput && (
                <button
                  type="button"
                  onClick={() => {
                    setRawInput("");
                    setQuestions([]);
                    setMissingIds([]);
                    setDuplicateIds([]);
                    setInvalidIds([]);
                    setHasLoadedOnce(false);
                    setPreviewConfirmed(false);
                  }}
                  className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Validation Summary */}
          {hasLoadedOnce && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm text-xs">
              <h3 className="font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider text-[11px]">
                Input Validation Report
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold">
                  Found: {questions.length}
                </div>
                <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold">
                  Duplicates: {duplicateIds.length}
                </div>
                <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 font-bold">
                  Missing: {missingIds.length}
                </div>
                <div className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold">
                  Invalid: {invalidIds.length}
                </div>
              </div>

              {missingIds.length > 0 && (
                <p className="text-[11px] text-red-600 dark:text-red-400">
                  <strong>Missing IDs:</strong> {missingIds.join(", ")}
                </p>
              )}
              {duplicateIds.length > 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  <strong>Duplicate IDs skipped:</strong> {duplicateIds.join(", ")}
                </p>
              )}
              {invalidIds.length > 0 && (
                <p className="text-[11px] text-red-600 dark:text-red-400">
                  <strong>Invalid format:</strong> {invalidIds.join(", ")}
                </p>
              )}
              {warningCount > 0 && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                  ⚠ {warningCount} question{warningCount === 1 ? "" : "s"} have missing answer/option warnings below. Review before exporting.
                </p>
              )}
            </div>
          )}

          {/* Question Order & Warnings List */}
          {questions.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Question Sequence ({activeQuestions.length} active)
                </h3>
                <span className="text-[10px] text-slate-400">Drag or use arrows</span>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {questions.map((q, idx) => {
                  const isExcluded = excludedIds.has(q.id);
                  const code = q.questionCode || q.id;
                  return (
                    <div
                      key={q.id}
                      draggable
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIndex !== null) moveQuestion(dragIndex, idx);
                        setDragIndex(null);
                      }}
                      className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                        isExcluded
                          ? "bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 opacity-50"
                          : q.warnings.length > 0
                          ? "bg-amber-50/50 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800"
                          : "bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-mono font-bold text-slate-800 dark:text-slate-100">
                          <span className="text-blue-600">#{idx + 1}</span>
                          <span className="truncate">{code}</span>
                          <span className="text-[10px] font-sans px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                            {q.subject}
                          </span>
                        </div>
                        {q.warnings.length > 0 && (
                          <p className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold mt-0.5">
                            ⚠ {q.warnings.join(" • ")}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveQuestion(idx, idx - 1)}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Move up"
                        >
                          <span className="material-symbols-outlined text-sm">arrow_upward</span>
                        </button>
                        <button
                          type="button"
                          disabled={idx === questions.length - 1}
                          onClick={() => moveQuestion(idx, idx + 1)}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Move down"
                        >
                          <span className="material-symbols-outlined text-sm">arrow_downward</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleExclude(q.id)}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
                          title={isExcluded ? "Include in export" : "Exclude from export"}
                        >
                          <span className="material-symbols-outlined text-sm">
                            {isExcluded ? "visibility_off" : "visibility"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeQuestion(q.id)}
                          className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950 text-red-600 cursor-pointer"
                          title="Remove"
                        >
                          <span className="material-symbols-outlined text-sm">close</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Export Settings */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-sm text-xs">
            <h3 className="font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 text-[11px]">
              PPT Export Settings (16:9 Black &amp; Orange)
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Language</label>
                <select
                  value={settings.language}
                  onChange={(e) => setSettings({ ...settings, language: e.target.value as PptLanguageMode })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-bold"
                >
                  <option value="ENGLISH">English</option>
                  <option value="HINDI">Hindi (हिंदी)</option>
                  <option value="BILINGUAL">Bilingual (EN + HI)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Font Sizing</label>
                <select
                  value={settings.fontSizeMode}
                  onChange={(e) => setSettings({ ...settings, fontSizeMode: e.target.value as PptFontMode })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-bold"
                >
                  <option value="auto">Auto-fit (Recommended)</option>
                  <option value="large">Large Classroom</option>
                  <option value="compact">Compact</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">PPT Filename</label>
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            <div className="space-y-2 pt-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.includeSourceBadge}
                  onChange={(e) => setSettings({ ...settings, includeSourceBadge: e.target.checked })}
                />
                <span>Show Question Source Badge (only if saved in DB)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.includeAnswerKey !== false}
                  onChange={(e) => setSettings({ ...settings, includeAnswerKey: e.target.checked })}
                />
                <span>Include automatic Answer Key slides at the end</span>
              </label>
            </div>
            <p className="text-[10px] text-slate-400">
              Pure Black (#000000) + Orange (#F97316) 16:9 slides. PDF export matches PPT slides 1:1.
            </p>
          </div>

          {/* Custom Pages / Additional Pages Manager */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-sm text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 text-[11px]">
                Custom Pages / Additional Pages ({customPages.length})
              </h3>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => addCustomPage("FRONT")}
                className="px-2.5 py-1 rounded-lg bg-orange-50 dark:bg-orange-950/40 border border-orange-300 dark:border-orange-700 text-orange-700 dark:text-orange-300 text-[11px] font-bold hover:bg-orange-100 cursor-pointer"
              >
                + Front Page
              </button>
              <button
                type="button"
                onClick={() => addCustomPage("SECOND")}
                className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 text-[11px] font-bold hover:bg-blue-100 cursor-pointer"
              >
                + Second Page
              </button>
              <button
                type="button"
                onClick={() => addCustomPage("LAST")}
                className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold hover:bg-emerald-100 cursor-pointer"
              >
                + Last Page
              </button>
            </div>

            {customPages.length > 0 && (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {customPages.map((pg, idx) => {
                  const isEditing = editingPageId === pg.id;
                  return (
                    <div
                      key={pg.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-2 bg-slate-50/70 dark:bg-slate-950/60"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pg.enabled}
                            onChange={(e) =>
                              setCustomPages((prev) =>
                                prev.map((x) => (x.id === pg.id ? { ...x, enabled: e.target.checked } : x))
                              )
                            }
                          />
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[9px] font-black uppercase">
                            {pg.placement}
                          </span>
                          <span className="font-bold truncate text-[11px]">{pg.title}</span>
                        </label>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveCustomPage(pg.id, -1)}
                            disabled={idx === 0}
                            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] disabled:opacity-30 cursor-pointer"
                            title="Move Up"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            onClick={() => moveCustomPage(pg.id, 1)}
                            disabled={idx === customPages.length - 1}
                            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] disabled:opacity-30 cursor-pointer"
                            title="Move Down"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPageId(isEditing ? null : pg.id)}
                            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-bold cursor-pointer"
                          >
                            {isEditing ? "Done" : "Edit"}
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateCustomPage(pg)}
                            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] cursor-pointer"
                            title="Duplicate"
                          >
                            Dup
                          </button>
                          <button
                            type="button"
                            onClick={() => setCustomPages((prev) => prev.filter((x) => x.id !== pg.id))}
                            className="px-1.5 py-0.5 rounded border border-red-200 text-red-600 text-[10px] cursor-pointer"
                            title="Delete"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                          <input
                            type="text"
                            placeholder="Title"
                            value={pg.title}
                            onChange={(e) =>
                              setCustomPages((prev) =>
                                prev.map((x) => (x.id === pg.id ? { ...x, title: e.target.value } : x))
                              )
                            }
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                          />
                          <input
                            type="text"
                            placeholder="Subtitle"
                            value={pg.subtitle ?? ""}
                            onChange={(e) =>
                              setCustomPages((prev) =>
                                prev.map((x) => (x.id === pg.id ? { ...x, subtitle: e.target.value } : x))
                              )
                            }
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                          />
                          {pg.placement === "FRONT" && (
                            <div className="grid grid-cols-2 gap-1.5">
                              <input
                                type="text"
                                placeholder="Exam Name"
                                value={pg.examName ?? ""}
                                onChange={(e) =>
                                  setCustomPages((prev) =>
                                    prev.map((x) => (x.id === pg.id ? { ...x, examName: e.target.value } : x))
                                  )
                                }
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                placeholder="Batch Name"
                                value={pg.batchName ?? ""}
                                onChange={(e) =>
                                  setCustomPages((prev) =>
                                    prev.map((x) => (x.id === pg.id ? { ...x, batchName: e.target.value } : x))
                                  )
                                }
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                placeholder="Subject"
                                value={pg.subject ?? ""}
                                onChange={(e) =>
                                  setCustomPages((prev) =>
                                    prev.map((x) => (x.id === pg.id ? { ...x, subject: e.target.value } : x))
                                  )
                                }
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                placeholder="Date"
                                value={pg.dateLabel ?? ""}
                                onChange={(e) =>
                                  setCustomPages((prev) =>
                                    prev.map((x) => (x.id === pg.id ? { ...x, dateLabel: e.target.value } : x))
                                  )
                                }
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                              />
                            </div>
                          )}
                          <textarea
                            rows={3}
                            placeholder="Body text or Markdown pipe table..."
                            value={pg.bodyText ?? ""}
                            onChange={(e) =>
                              setCustomPages((prev) =>
                                prev.map((x) => (x.id === pg.id ? { ...x, bodyText: e.target.value } : x))
                              )
                            }
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                const reader = new FileReader();
                                reader.onload = () => {
                                  const dataUrl = typeof reader.result === "string" ? reader.result : null;
                                  setCustomPages((prev) =>
                                    prev.map((x) => (x.id === pg.id ? { ...x, imageDataUrl: dataUrl } : x))
                                  );
                                };
                                reader.readAsDataURL(file);
                              }}
                              className="text-[10px] w-full"
                            />
                            {pg.imageDataUrl && (
                              <select
                                value={pg.layoutMode ?? "DESIGNED"}
                                onChange={(e) =>
                                  setCustomPages((prev) =>
                                    prev.map((x) =>
                                      x.id === pg.id
                                        ? { ...x, layoutMode: e.target.value as "DESIGNED" | "FULL_IMAGE" }
                                        : x
                                    )
                                  )
                                }
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[10px]"
                              >
                                <option value="DESIGNED">Side Image</option>
                                <option value="FULL_IMAGE">Full Slide</option>
                              </select>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN (8 cols): Live 16:9 Slide Preview + Download */}
        <div className="lg:col-span-8 space-y-4">
          {/* Preview Toolbar */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={previewSlideIdx <= 0}
                onClick={() => setPreviewSlideIdx((i) => Math.max(0, i - 1))}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                ← Prev
              </button>
              <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-200 px-2">
                {deck.length > 0 ? `Slide ${previewSlideIdx + 1} / ${deck.length}` : "0 Slides"}
              </span>
              <button
                type="button"
                disabled={previewSlideIdx >= deck.length - 1}
                onClick={() => setPreviewSlideIdx((i) => Math.min(deck.length - 1, i + 1))}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                Next →
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-bold">
                {([75, 100, 125] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoomPercent(z)}
                    className={`px-2 py-1 rounded-lg cursor-pointer ${
                      zoomPercent === z ? "bg-white dark:bg-slate-700 shadow-2xs text-orange-600" : "text-slate-500"
                    }`}
                  >
                    {z}%
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPreviewSlideIdx(0)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 cursor-pointer"
                title="Refresh Preview"
              >
                Refresh
              </button>
            </div>
          </div>

          {/* 16:9 Pure Black + Orange Slide Canvas */}
          <div className="bg-slate-200/70 dark:bg-slate-950 rounded-2xl p-3 sm:p-6 border border-slate-300 dark:border-slate-800 overflow-x-auto flex justify-center">
            {!currentDeckSlide ? (
              <div className="w-full aspect-video bg-black rounded-xl border border-dashed border-zinc-700 flex flex-col items-center justify-center text-center p-8 space-y-2">
                <span className="material-symbols-outlined text-4xl text-orange-500">slideshow</span>
                <p className="text-sm font-bold text-white">
                  No Slide Preview Yet
                </p>
                <p className="text-xs text-zinc-400 max-w-md">
                  Paste Question IDs on the left and click &ldquo;Fetch &amp; Preview Slides&rdquo; to inspect the exact 16:9 Atomic Pathshala Black &amp; Orange slides.
                </p>
              </div>
            ) : currentDeckSlide.kind === "CUSTOM" ? (
              <div style={{ width: `${zoomPercent}%`, maxWidth: "100%" }} className="transition-all">
                <div className="w-full aspect-video bg-black text-white rounded-xl shadow-2xl border border-zinc-800 p-5 flex flex-col justify-between overflow-hidden">
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                    <span className="px-3 py-1 rounded-md bg-orange-500 text-black font-bold text-xs">
                      {currentDeckSlide.page.placement === "FRONT"
                        ? "Front Page"
                        : currentDeckSlide.page.placement === "SECOND"
                        ? "Instructions"
                        : "Notes & Info"}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-zinc-200">ATOMIC PATHSHALA</span>
                      <img src="/brand/logo.png" alt="Logo" className="h-7 w-auto object-contain" />
                    </div>
                  </div>
                  <div className="flex-1 py-4 space-y-2 overflow-hidden">
                    <h2 className="text-xl font-bold text-white">{currentDeckSlide.page.title}</h2>
                    {currentDeckSlide.page.subtitle && (
                      <p className="text-sm text-zinc-400">{currentDeckSlide.page.subtitle}</p>
                    )}
                    {currentDeckSlide.page.bodyText && (
                      <p className="text-xs text-zinc-200 whitespace-pre-line">{currentDeckSlide.page.bodyText}</p>
                    )}
                  </div>
                </div>
              </div>
            ) : currentDeckSlide.kind === "ANSWER_KEY" ? (
              <div style={{ width: `${zoomPercent}%`, maxWidth: "100%" }} className="transition-all">
                <div className="w-full aspect-video bg-black text-white rounded-xl shadow-2xl border border-zinc-800 p-5 flex flex-col overflow-hidden">
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-2 mb-3">
                    <span className="px-3 py-1 rounded-md bg-orange-500 text-black font-bold text-xs">
                      Answer Key ({currentDeckSlide.pageIndex + 1}/{currentDeckSlide.totalAnswerPages})
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-zinc-200">ATOMIC PATHSHALA</span>
                      <img src="/brand/logo.png" alt="Logo" className="h-7 w-auto object-contain" />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    {[0, 1, 2].map((c) => {
                      const slice = currentDeckSlide.entries.slice(c * 8, (c + 1) * 8);
                      if (slice.length === 0) return null;
                      return (
                        <table key={c} className="w-full border-collapse">
                          <thead>
                            <tr className="bg-orange-500 text-black">
                              <th className="border border-orange-500 px-2 py-1">Q. No.</th>
                              <th className="border border-orange-500 px-2 py-1">Answer</th>
                            </tr>
                          </thead>
                          <tbody>
                            {slice.map((e) => (
                              <tr key={e.questionNumber}>
                                <td className="border border-zinc-700 px-2 py-1 text-center font-bold">{e.displayNo}</td>
                                <td className={`border border-zinc-700 px-2 py-1 text-center font-bold ${e.verified ? "text-yellow-400" : "text-red-400"}`}>
                                  {e.correctAnswer}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div
                style={{ width: `${zoomPercent}%`, maxWidth: "100%" }}
                className="transition-all"
              >
                <div className="w-full aspect-video bg-black text-white rounded-xl shadow-2xl border border-zinc-800 p-4 sm:p-5 flex flex-col justify-between overflow-hidden relative">
                  {/* UPPER PORTION: Swapped Header (Question No. Top-Left, Logo Top-Right) */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-4 pb-2 border-b border-zinc-800">
                      <div className="flex items-center gap-2">
                        <div
                          className="inline-flex items-center px-3 py-1 rounded-md bg-orange-500 text-black font-bold text-xs tracking-tight shrink-0"
                          style={{ fontFamily: "'Times New Roman', serif" }}
                        >
                          {currentDeckSlide.headerTitle}
                        </div>
                        {currentDeckSlide.sourceLabel && (
                          <span className="inline-block px-2 py-0.5 rounded-full bg-black border border-yellow-400 text-yellow-400 text-[10px] font-bold">
                            {currentDeckSlide.sourceLabel}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold tracking-wide text-zinc-200" style={{ fontFamily: "'Times New Roman', serif" }}>
                          ATOMIC PATHSHALA
                        </span>
                        <img
                          src="/brand/logo.png"
                          alt="Atomic Pathshala Logo"
                          className="h-8 w-auto object-contain shrink-0"
                        />
                      </div>
                    </div>

                    {/* Question Statement + Tables + Options + Right-side Diagram */}
                    <div className="flex flex-col sm:flex-row gap-3 items-start">
                      <div className="flex-1 min-w-0">
                        {currentDeckSlide.effectiveLanguage === "BILINGUAL" && currentDeckSlide.statementHi ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="sm:border-r sm:border-zinc-800 sm:pr-3 space-y-1.5 text-xs text-white leading-snug" style={{ fontFamily: "'Times New Roman', serif" }}>
                              {parseQuestionBlocks(currentDeckSlide.statementEn).map((b, bi) =>
                                b.type === "table" ? (
                                  <table key={bi} className="w-full border-collapse text-[11px] my-1">
                                    {b.headers.length > 0 && (
                                      <thead>
                                        <tr>
                                          {b.headers.map((h, hi) => (
                                            <th key={hi} className="border border-zinc-600 bg-zinc-900 px-1.5 py-1 text-left text-orange-400">{h}</th>
                                          ))}
                                        </tr>
                                      </thead>
                                    )}
                                    <tbody>
                                      {b.rows.map((r, ri) => (
                                        <tr key={ri}>
                                          {r.map((c, ci) => (
                                            <td key={ci} className="border border-zinc-700 px-1.5 py-1">{c}</td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                ) : (
                                  <FormulaText key={bi} text={b.content} className="block text-white" />
                                )
                              )}
                              <div className="space-y-1 pt-1">
                                {currentDeckSlide.optionsEn.map((opt) => (
                                  <div key={opt.marker} className="flex items-start gap-1.5 text-xs text-white">
                                    <span className="w-4 h-4 rounded-full bg-orange-500 text-black font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                                      {opt.marker}
                                    </span>
                                    <FormulaText text={opt.text} className="inline text-white" />
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div className="space-y-1.5 text-sm text-zinc-100 leading-snug" style={{ fontFamily: "'Kokila', 'Noto Serif Devanagari', serif" }}>
                              {parseQuestionBlocks(currentDeckSlide.statementHi).map((b, bi) =>
                                b.type === "table" ? (
                                  <table key={bi} className="w-full border-collapse text-xs my-1">
                                    {b.headers.length > 0 && (
                                      <thead>
                                        <tr>
                                          {b.headers.map((h, hi) => (
                                            <th key={hi} className="border border-zinc-600 bg-zinc-900 px-1.5 py-1 text-left text-orange-400">{h}</th>
                                          ))}
                                        </tr>
                                      </thead>
                                    )}
                                    <tbody>
                                      {b.rows.map((r, ri) => (
                                        <tr key={ri}>
                                          {r.map((c, ci) => (
                                            <td key={ci} className="border border-zinc-700 px-1.5 py-1">{c}</td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                ) : (
                                  <FormulaText key={bi} text={b.content} className="block text-zinc-100" />
                                )
                              )}
                              <div className="space-y-1 pt-1">
                                {(currentDeckSlide.optionsHi.length > 0 ? currentDeckSlide.optionsHi : currentDeckSlide.optionsEn).map((opt) => (
                                  <div key={opt.marker} className="flex items-start gap-1.5 text-sm text-zinc-100">
                                    <span className="w-4 h-4 rounded-full bg-orange-500 text-black font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5" style={{ fontFamily: "'Times New Roman', serif" }}>
                                      {opt.marker}
                                    </span>
                                    <FormulaText text={opt.text} className="inline text-zinc-100" />
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="space-y-1.5 text-xs sm:text-sm text-white leading-snug"
                            style={{
                              fontFamily:
                                currentDeckSlide.effectiveLanguage === "HINDI"
                                  ? "'Kokila', 'Noto Serif Devanagari', serif"
                                  : "'Times New Roman', serif",
                            }}
                          >
                            {parseQuestionBlocks(
                              currentDeckSlide.effectiveLanguage === "HINDI"
                                ? currentDeckSlide.statementHi ?? ""
                                : currentDeckSlide.statementEn
                            ).map((b, bi) =>
                              b.type === "table" ? (
                                <table key={bi} className="w-full border-collapse text-xs my-1">
                                  {b.headers.length > 0 && (
                                    <thead>
                                      <tr>
                                        {b.headers.map((h, hi) => (
                                          <th key={hi} className="border border-zinc-600 bg-zinc-900 px-2 py-1 text-left text-orange-400">{h}</th>
                                        ))}
                                      </tr>
                                    </thead>
                                  )}
                                  <tbody>
                                    {b.rows.map((r, ri) => (
                                      <tr key={ri}>
                                        {r.map((c, ci) => (
                                          <td key={ci} className="border border-zinc-700 px-2 py-1">{c}</td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              ) : (
                                <FormulaText key={bi} text={b.content} className="block text-white" />
                              )
                            )}
                            <div className="space-y-1 pt-1">
                              {(currentDeckSlide.effectiveLanguage === "HINDI"
                                ? currentDeckSlide.optionsHi
                                : currentDeckSlide.optionsEn
                              ).map((opt) => (
                                <div key={opt.marker} className="flex items-start gap-2 text-xs sm:text-sm text-white">
                                  <span className="w-4 h-4 rounded-full bg-orange-500 text-black font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5" style={{ fontFamily: "'Times New Roman', serif" }}>
                                    {opt.marker}
                                  </span>
                                  <FormulaText text={opt.text} className="inline text-white" />
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {currentDeckSlide.question.camDrawData ? (
                        <div className="w-full sm:w-44 shrink-0 p-1.5 rounded bg-white flex justify-center">
                          <CamDrawRenderer
                            document={currentDeckSlide.question.camDrawData as Parameters<typeof CamDrawRenderer>[0]["document"]}
                            theme="light"
                            maxWidth={176}
                            className="w-full max-w-full"
                          />
                        </div>
                      ) : currentDeckSlide.question.imageUrl ? (
                        <div className="w-full sm:w-44 shrink-0 flex justify-center">
                          <img
                            src={currentDeckSlide.question.imageUrl}
                            alt="Question Diagram"
                            className="max-h-32 max-w-full object-contain"
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Automatic Pre-Export Validation Checklist */}
          {deck.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 shadow-sm">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Pre-Export Validation ({deck.length} total slides/pages)
                </h4>
                <span className={`text-[11px] font-bold ${validation.valid ? "text-emerald-600" : "text-red-600"}`}>
                  {validation.valid ? "All checks passed" : "Action required"}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                {validation.checks.map((chk) => (
                  <div key={chk.label} className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span className={chk.passed ? "text-emerald-600 font-bold" : "text-red-600 font-bold"}>
                      {chk.passed ? "✓" : "✗"}
                    </span>
                    <span>{chk.label}</span>
                  </div>
                ))}
              </div>
              {validation.warnings.length > 0 && (
                <div className="mt-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-2 text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                  {validation.warnings.map((w) => (
                    <p key={w}>⚠ {w}</p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Preview Confirmation & Download Bar */}
          {deck.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
              <label className="flex items-center gap-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={previewConfirmed}
                  onChange={(e) => setPreviewConfirmed(e.target.checked)}
                  className="w-4 h-4 accent-orange-500"
                />
                <span>
                  I have verified the slide preview ({activeQuestions.length} questions, {deck.length} slides/pages)
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={previewingPdf || activeQuestions.length === 0}
                  onClick={() => void handlePreviewPdf()}
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-base">visibility</span>
                  <span>{previewingPdf ? "Rendering PDF..." : "Preview PDF"}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf || !previewConfirmed || !validation.valid || activeQuestions.length === 0}
                  onClick={() => void handleDownloadPdf()}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-black shadow-md transition disabled:opacity-50 cursor-pointer flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-base">picture_as_pdf</span>
                  <span>{exportingPdf ? "Generating 16:9 PDF..." : "Download PDF"}</span>
                </button>
                <button
                  type="button"
                  disabled={exporting || !previewConfirmed || !validation.valid || activeQuestions.length === 0}
                  onClick={() => void handleDownloadPpt()}
                  className="px-5 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-black text-xs font-black shadow-md transition disabled:opacity-50 cursor-pointer flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-base">download</span>
                  <span>{exporting ? "Generating Editable .pptx..." : "Download PPT"}</span>
                </button>
              </div>
            </div>
          )}

          {/* Inline 16:9 PDF Preview Modal */}
          {pdfPreviewUrl && (
            <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
              <div className="w-full max-w-5xl h-[85vh] bg-slate-950 rounded-2xl border border-slate-800 flex flex-col overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 text-white text-xs font-bold">
                  <span>16:9 PDF Preview ({deck.length} pages — exact PPT replica)</span>
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(pdfPreviewUrl);
                      setPdfPreviewUrl(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <iframe src={pdfPreviewUrl} className="flex-1 w-full border-0 bg-black" title="16:9 PDF Preview" />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
