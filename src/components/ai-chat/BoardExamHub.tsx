"use client";

import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  FileQuestion,
  GraduationCap,
  Loader2,
  Printer,
  RefreshCw,
  Sparkles,
  Download,
  AlertTriangle,
  Database,
} from "lucide-react";
import Link from "next/link";
import { useState, useEffect } from "react";
import {
  BOARDS,
  CLASSES,
  LANGUAGES,
  MODES,
  SUBJECTS_BY_CLASS,
  type BoardClass,
  type BoardLanguage,
  type BoardMode,
  type BoardPaper,
  type BoardSubPart,
} from "@/lib/ai-chat/boardExam";
import type { ReferenceAnalysisSummary } from "@/lib/board-exam/reference-analyzer";
import { ReportQuestionButton } from "@/components/student/ReportQuestionButton";
import { StudentPyqExplorer } from "@/components/board-exam/StudentPyqExplorer";

interface SubPartBlockProps {
  part: BoardSubPart;
  index: number;
  globalReveal?: boolean;
  paperInfo?: {
    board: string;
    className: string;
    subject: string;
    year?: string;
  };
}

function SubPartBlock({ part, index, globalReveal, paperInfo }: SubPartBlockProps) {
  const [localRevealed, setLocalRevealed] = useState<boolean | null>(null);
  const revealed = localRevealed !== null ? localRevealed : Boolean(globalReveal);
  const label = String.fromCharCode(97 + index);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs transition-colors dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          {part.textHi && (
            <p className="text-sm font-medium leading-relaxed text-slate-900 dark:text-slate-100">
              <span className="mr-1.5 font-bold text-amber-600 dark:text-amber-400">
                ({part.label ?? label})
              </span>
              {part.textHi}
            </p>
          )}
          <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
            {!part.textHi && (
              <span className="mr-1.5 font-bold text-amber-600 dark:text-amber-400">
                ({part.label ?? label})
              </span>
            )}
            {part.text}
          </p>
          {(part.topic || part.priority) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px]">
              {part.priority && (
                <span
                  className={`rounded-full px-2 py-0.5 font-bold ${
                    part.priority === "HIGH"
                      ? "bg-rose-100 text-rose-700"
                      : part.priority === "MEDIUM"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {part.priority} PRIORITY
                </span>
              )}
              {part.topic && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {part.chapter ? `${part.chapter} • ` : ""}
                  {part.topic}
                </span>
              )}
              {part.supportingYears && part.supportingYears.length > 0 && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
                  Refs: {part.supportingYears.join(", ")}
                </span>
              )}
            </div>
          )}
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
          {part.marks} {part.marks === 1 ? "Mark" : "Marks"}
        </span>
      </div>

      {(part.type === "mcq" || part.type === "assertion_reason") && (part.options || part.optionsHi) && (
        <div className="mt-3 grid gap-1.5 pl-3 sm:grid-cols-2">
          {(part.options || part.optionsHi || []).map((option, optIndex) => {
            const isCorrect = optIndex === part.correctIndex;
            const hiOpt = part.optionsHi?.[optIndex];
            return (
              <div
                key={optIndex}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-all ${
                  revealed && isCorrect
                    ? "border-emerald-500 bg-emerald-50 font-bold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                    : "border-slate-200 bg-slate-50/70 text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300"
                }`}
              >
                <span className="font-mono font-semibold">
                  ({String.fromCharCode(65 + optIndex)})
                </span>
                <span className="flex-1">
                  {hiOpt && <span className="block font-medium">{hiOpt}</span>}
                  {option}
                </span>
                {revealed && isCorrect && (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                )}
              </div>
            );
          })}
        </div>
      )}

      {(part.answer || part.answerHi) && revealed && (
        <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-50/80 p-3 text-xs leading-relaxed text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200 space-y-1.5">
          <span className="block font-bold text-emerald-700 dark:text-emerald-400">
            Detailed Marking-Scheme Solution:
          </span>
          {part.answerHi && <p className="font-medium">{part.answerHi}</p>}
          {part.answer && <p>{part.answer}</p>}
        </div>
      )}

      {(part.options || part.answer) && (
        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 dark:border-slate-800/80">
          <ReportQuestionButton
            questionId={`board_${paperInfo?.board || "BOARD"}_${paperInfo?.className || "12"}_${part.label || index}`}
            variant="text"
            label="Answer seems wrong? Report it"
            questionMeta={{
              statement: part.text,
              options: part.options,
              correctAnswer: part.correctIndex !== undefined && part.options ? part.options[part.correctIndex] : undefined,
              solution: part.answer,
              subject: paperInfo?.subject,
              chapter: `${paperInfo?.board || "Board"} Class ${paperInfo?.className || "12"}`,
              source: "BOARD_EXAM_HUB",
            }}
          />
          <button
            type="button"
            onClick={() => setLocalRevealed(!revealed)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 hover:underline dark:text-blue-400"
          >
            {revealed ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            {revealed ? "Hide Answer" : "Reveal Answer & Solution"}
          </button>
        </div>
      )}
    </div>
  );
}

function PaperView({ paper, onReset }: { paper: BoardPaper; onReset: () => void }) {
  const [globalReveal, setGlobalReveal] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const boardLabel = BOARDS.find((b) => b.value === paper.board)?.label ?? paper.board;

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const res = await fetch("/api/board-exam/expected/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paper }),
      });
      if (!res.ok) throw new Error("PDF generation failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `AtomicPathshala_${paper.board}_Class${paper.className}_${paper.subject}_${paper.mode}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      handlePrint();
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-blue-600 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
              {paper.paperTypeLabel || "ATOMIC PATHSHALA MODEL PAPER"}
            </span>
            <span className="rounded-md bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
              {boardLabel}
            </span>
            <span className="rounded-md bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
              Class {paper.className}
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
            {paper.subject}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {paper.mode === "most_expected"
              ? "AI-Generated Evidence-Based Most Expected Paper"
              : paper.mode === "pyq"
                ? "Previous Year Pattern Practice"
                : "Board Pattern Model Paper"}{" "}
            • Total Marks: <span className="font-semibold text-slate-700 dark:text-slate-200">{paper.totalMarks}</span> • Time Allowed:{" "}
            <span className="font-semibold text-slate-700 dark:text-slate-200">{paper.timeAllowed}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => setGlobalReveal((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {globalReveal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {globalReveal ? "Hide All Solutions" : "Show All Solutions"}
          </button>
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadPdf()}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
          >
            {downloadingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {downloadingPdf ? "Rendering PDF..." : "Download Premium PDF"}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            New Paper
          </button>
        </div>
      </div>

      {paper.validationReport && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="font-bold text-slate-800 dark:text-slate-200 mb-1">
            Blueprint &amp; Validation Status:{" "}
            <span className={paper.validationReport.passed ? "text-emerald-600" : "text-amber-600"}>
              {paper.validationReport.passed ? "ALL CHECKS PASSED" : "PASSED WITH WARNINGS"}
            </span>
          </div>
          <div className="grid sm:grid-cols-2 gap-1 text-[11px] text-slate-600 dark:text-slate-400">
            {paper.validationReport.checks.map((c, idx) => (
              <div key={idx}>
                {c.passed ? "✓" : "⚠"} <span className="font-semibold">{c.name}:</span> {c.detail}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
        <span className="font-bold">Important Instructions:</span> All questions are compulsory. Internal choices are provided in Long Answer sections. Read each question carefully before attempting.
      </div>

      {/* Questions Stack */}
      <div className="mt-8 space-y-8">
        {paper.questions.map((question) => (
          <div key={question.id} className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-2 dark:border-slate-800">
              <span className="text-xs font-extrabold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                {question.sectionTitle}
              </span>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Question {question.questionNumber}
              </span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900/50">
              <div className="space-y-3.5">
                {question.subParts.map((part, i) => (
                  <SubPartBlock
                    key={i}
                    part={part}
                    index={i}
                    globalReveal={globalReveal}
                    paperInfo={{
                      board: paper.board,
                      className: paper.className,
                      subject: paper.subject,
                      year: paper.year,
                    }}
                  />
                ))}
              </div>

              {question.orAlternative && question.orAlternative.length > 0 && (
                <div className="mt-5 pt-3">
                  <div className="relative my-4 text-center">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-slate-200 dark:border-slate-700" />
                    </div>
                    <span className="relative rounded-full bg-slate-200 px-3 py-1 text-xs font-black tracking-widest text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      OR
                    </span>
                  </div>
                  <div className="space-y-3.5">
                    {question.orAlternative.map((part, i) => (
                      <SubPartBlock
                        key={i}
                        part={part}
                        index={i}
                        globalReveal={globalReveal}
                        paperInfo={{
                          board: paper.board,
                          className: paper.className,
                          subject: paper.subject,
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface BoardExamHubProps {
  backUrl?: string;
  backLabel?: string;
}

export function BoardExamHub({
  backUrl = "/practice",
  backLabel = "Return to Practice",
}: BoardExamHubProps) {
  const [category, setCategory] = useState<"pyq" | "model">("pyq");
  const [board, setBoard] = useState("BIHAR_BOARD");
  const [className, setClassName] = useState<BoardClass>("12th");
  const [subject, setSubject] = useState("Physics");
  const [language, setLanguage] = useState<BoardLanguage>("bilingual");
  const [mode, setMode] = useState<BoardMode>("most_expected");
  const [loading, setLoading] = useState(false);
  const [pipelineStageMsg, setPipelineStageMsg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [paper, setPaper] = useState<BoardPaper | null>(null);
  const [refAnalysis, setRefAnalysis] = useState<ReferenceAnalysisSummary | null>(null);
  const [loadingRefs, setLoadingRefs] = useState(false);

  const subjects = SUBJECTS_BY_CLASS[className];

  useEffect(() => {
    let active = true;
    setLoadingRefs(true);
    fetch(
      `/api/board-exam/references?board=${encodeURIComponent(board)}&className=${encodeURIComponent(
        className
      )}&subject=${encodeURIComponent(subject)}`
    )
      .then((r) => r.json())
      .then((d) => {
        if (active && d.analysis) setRefAnalysis(d.analysis);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingRefs(false);
      });
    return () => {
      active = false;
    };
  }, [board, className, subject]);

  const handleGenerate = async () => {
    if (!board || !subject) {
      setError("Please select both a Board and a Subject.");
      return;
    }
    setLoading(true);
    setError(null);
    setPipelineStageMsg("Collecting reference papers & analysing historical trends...");
    const t1 = setTimeout(() => setPipelineStageMsg("Mapping syllabus & building board examination blueprint..."), 2200);
    const t2 = setTimeout(() => setPipelineStageMsg("Generating high-priority questions & detailed solutions..."), 5500);
    const t3 = setTimeout(() => setPipelineStageMsg("Validating marks distribution & solution depth..."), 11000);
    try {
      const response = await fetch("/api/ai-chat/board-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ board, className, subject, language, mode }),
      });
      const data = (await response.json()) as { paper?: BoardPaper; error?: string };
      if (!response.ok || !data.paper) {
        throw new Error(data.error ?? "Could not generate the paper.");
      }
      setPaper(data.paper);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not generate the paper.");
    } finally {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      setLoading(false);
      setPipelineStageMsg("");
    }
  };

  if (paper) {
    return (
      <main className="min-h-dvh bg-white dark:bg-slate-950">
        <PaperView paper={paper} onReset={() => setPaper(null)} />
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-slate-50/60 dark:bg-slate-950">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/20">
              <GraduationCap className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                Atomic Pathshala
              </p>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
                BOARD EXAM PAPERS
              </h1>
            </div>
          </div>
          <Link
            href={backUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            {backLabel}
          </Link>
        </div>

        {/* Category Switcher: Category A (PYQ) vs Category B (Expected / Model Papers) */}
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setCategory("pyq")}
            className={`rounded-xl px-4 py-2.5 text-left transition ${
              category === "pyq"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <div className="text-xs font-extrabold uppercase tracking-wider">Category A</div>
            <div className="text-sm font-bold">Previous Year Papers (PYQ)</div>
          </button>
          <button
            type="button"
            onClick={() => setCategory("model")}
            className={`rounded-xl px-4 py-2.5 text-left transition ${
              category === "model"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <div className="text-xs font-extrabold uppercase tracking-wider">Category B</div>
            <div className="text-sm font-bold">Expected / Model Papers 2027</div>
          </button>
        </div>

        {category === "pyq" ? (
          <div className="mt-5">
            <StudentPyqExplorer />
          </div>
        ) : (
          <>
            <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
              AI-assisted practice generator (clearly distinct from official Bihar Board historical PYQs).
            </p>

            {/* Configuration Card */}
        <div className="mt-6 space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          {/* Board Selector */}
          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              1. Select Board
            </label>
            <select
              value={board}
              onChange={(event) => setBoard(event.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none transition focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-800/80 dark:text-white"
            >
              {BOARDS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {/* Class Selector */}
          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              2. Select Class
            </label>
            <div className="grid grid-cols-2 gap-3">
              {CLASSES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    setClassName(item.value);
                    const newSubs = SUBJECTS_BY_CLASS[item.value];
                    if (newSubs && newSubs[0]) setSubject(newSubs[0]);
                  }}
                  className={`rounded-xl border px-4 py-2.5 text-sm font-bold transition-all ${
                    className === item.value
                      ? "border-blue-600 bg-blue-50 text-blue-700 shadow-xs dark:bg-blue-950/40 dark:text-blue-300"
                      : "border-slate-200 bg-slate-50/50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Subject Selector */}
          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              3. Select Subject
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {subjects.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setSubject(item)}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                    subject === item
                      ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                      : "border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          {/* Paper Mode & Year Grid */}
          <div className="grid gap-4 sm:grid-cols-2">
            {/* Paper Mode */}
            <div>
              <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                4. Paper Type
              </label>
              <div className="space-y-2">
                {MODES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setMode(item.value)}
                    className={`w-full rounded-xl border p-3 text-left transition-all ${
                      mode === item.value
                        ? "border-blue-600 bg-blue-50/80 dark:bg-blue-950/30"
                        : "border-slate-200 bg-slate-50/50 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/50"
                    }`}
                  >
                    <p
                      className={`text-xs font-bold ${
                        mode === item.value
                          ? "text-blue-700 dark:text-blue-300"
                          : "text-slate-900 dark:text-white"
                      }`}
                    >
                      {item.label}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {item.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Step 5 — Reference Analysis (Replaces Target Year Dropdown) */}
            <div className="space-y-4">
              <div>
                <label className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  <Database className="h-3.5 w-3.5 text-blue-600" />
                  5. All Available Reference Papers
                </label>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/50">
                  {loadingRefs ? (
                    <div className="flex items-center gap-2 text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Scanning available board references...
                    </div>
                  ) : refAnalysis ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <div className="flex justify-between rounded bg-white px-2 py-1 dark:bg-slate-900">
                          <span className="text-slate-600 dark:text-slate-400">Previous-Year Papers</span>
                          <span className="font-bold text-slate-900 dark:text-white">{refAnalysis.counts.previousYearPapers}</span>
                        </div>
                        <div className="flex justify-between rounded bg-white px-2 py-1 dark:bg-slate-900">
                          <span className="text-slate-600 dark:text-slate-400">Official Sample Papers</span>
                          <span className="font-bold text-slate-900 dark:text-white">{refAnalysis.counts.officialSamplePapers}</span>
                        </div>
                        <div className="flex justify-between rounded bg-white px-2 py-1 dark:bg-slate-900">
                          <span className="text-slate-600 dark:text-slate-400">Syllabus Documents</span>
                          <span className="font-bold text-slate-900 dark:text-white">{refAnalysis.counts.syllabusDocuments}</span>
                        </div>
                        <div className="flex justify-between rounded bg-white px-2 py-1 dark:bg-slate-900">
                          <span className="text-slate-600 dark:text-slate-400">Marking Schemes</span>
                          <span className="font-bold text-slate-900 dark:text-white">{refAnalysis.counts.markingSchemes}</span>
                        </div>
                      </div>
                      {refAnalysis.availableYears.length > 0 && (
                        <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                          Analysing all {refAnalysis.totalReferenceQuestions} verified DB questions across years:{" "}
                          {refAnalysis.availableYears.join(", ")}
                        </p>
                      )}
                      {refAnalysis.warnings.length > 0 && (
                        <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-[10px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{refAnalysis.warnings[0]}</span>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Language Selector */}
              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  6. Medium / Language
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {LANGUAGES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setLanguage(item.value)}
                      className={`rounded-lg border px-2 py-1.5 text-center text-xs font-semibold transition-all ${
                        language === item.value
                          ? "border-amber-500 bg-amber-500 text-white shadow-xs"
                          : "border-slate-200 bg-slate-50/50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {error && (
            <p className="rounded-xl border-l-4 border-red-500 bg-red-50 p-3 text-xs font-medium text-red-700 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          )}

          {/* Action Button */}
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-500/25 transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {pipelineStageMsg || "Generating Most Expected Paper..."}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                {mode === "most_expected"
                  ? "Generate Most Expected Paper"
                  : mode === "pyq"
                    ? "Generate PYQ Practice Paper"
                    : "Generate Board Pattern Model Paper"}
              </>
            )}
          </button>

          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-600 dark:text-slate-300">
            <FileQuestion className="h-3.5 w-3.5" />
            AI analyses all available references to identify high-priority concepts and generate an upcoming examination-oriented paper.
          </p>
        </div>
          </>
        )}
      </div>
    </main>
  );
}
