"use client";
import {
  AlertCircle,
  ArrowLeft,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ClipboardList,
  History,
  Search,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MathText } from "@/components/ai-chat/MathText";
import { MatchColumnsTable } from "@/components/questions/MatchColumnsTable";
import { getMatchColumns } from "@/lib/questions/match-columns";
import { BilingualQuestionView } from "@/components/ai-chat/BilingualQuestionView";
import { ConsolidatedSolutionCard } from "@/components/ai-chat/ConsolidatedSolutionCard";
import { ReportQuestionButton } from "@/components/student/ReportQuestionButton";
import {
  isHindiMode,
  normalizePracticeLanguage,
  readStoredPracticeLanguage,
  writeStoredPracticeLanguage,
  type NormalizedLanguage,
} from "@/lib/ai-chat/language";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";
import {
  formatStructuredSolution,
  QUESTION_TYPE_LABELS,
  type QuizConfigEntry,
  type QuizAnswer,
  type QuizQuestion,
  type QuizSubject,
  type QuizLevel,
  type QuestionType,
} from "@/lib/ai-chat/quiz";
import { PYQ_AVAILABLE_YEARS } from "@/lib/ai-chat/pyqBank";
import jsPDF from "jspdf";
import html2canvas from "html2canvas-pro";
import { NCERT_CHAPTERS } from "@/lib/ai-chat/ncertChapters";
import { CustomSelect } from "@/components/ui/Select";

type QuizStage =
  | "modeSelect"
  | "subjectForm"
  | "topicForm"
  | "pyqForm"
  | "ncertForm"
  | "loading"
  | "active"
  | "summary"
  | "review";
type QuizLanguage = NormalizedLanguage;
type PyqSubjectOption = "Biology" | "Physics" | "Chemistry";

interface SubjectTally {
  subject: string;
  correct: number;
  wrong: number;
  unattempted: number;
}
interface QuizModeProps {
  onClose: () => void;
  showInstantFeedback?: boolean;
  initialMode?: "topic" | "subject" | "pyq" | "ncert";
}
const SUBJECT_OPTIONS: { value: QuizSubject; label: string }[] = [
  { value: "Biology", label: "Biology Quiz (20 Q)" },
  { value: "Physics", label: "Physics Quiz (10 Q)" },
  { value: "Chemistry", label: "Chemistry Quiz (10 Q)" },
  { value: "Full NEET", label: "Full NEET Quiz (40 Q)" },
];
const LANGUAGE_OPTIONS: { value: QuizLanguage; label: string }[] = [
  { value: "hi", label: "Bilingual (English + हिंदी)" },
  { value: "en", label: "English" },
];
const LEVEL_OPTIONS: { value: QuizLevel; label: string }[] = [
  { value: "Easy", label: "Easy" },
  { value: "Medium", label: "Medium" },
  { value: "Hard", label: "Hard" },
  { value: "Mixed", label: "Mixed" },
];
const TOPIC_SUBJECT_OPTIONS: { value: Exclude<QuizSubject, "Full NEET">; label: string }[] = [
  { value: "Biology", label: "Biology" },
  { value: "Physics", label: "Physics" },
  { value: "Chemistry", label: "Chemistry" },
];
const PYQ_SUBJECT_OPTIONS: { value: PyqSubjectOption; label: string }[] = [
  { value: "Biology", label: "Biology" },
  { value: "Physics", label: "Physics" },
  { value: "Chemistry", label: "Chemistry" },
];
const FORMAT_OPTIONS: { value: QuestionType | ""; label: string }[] = [
  { value: "", label: "Mixed (Auto Mix)" },
  ...(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((key) => ({
    value: key,
    label: QUESTION_TYPE_LABELS[key],
  })),
];
const PDF_PAGE_PX = 1080;

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function generateQuizId() {
  const sixDigits = Math.floor(100000 + Math.random() * 900000);
  return String(sixDigits);
}
async function waitForImages(container: HTMLElement) {
  const imgs = Array.from(container.querySelectorAll("img"));
  await Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 4000);
            img.onload = () => {
              clearTimeout(timer);
              resolve();
            };
            img.onerror = () => {
              clearTimeout(timer);
              resolve();
            };
          })
    )
  );
}
function nextFrame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** Letters and digits only, labels like "Statement I:" / "(a)" removed — for "is this already in the question text?". */
function compareKey(text: string | null | undefined): string {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/^\s*(?:statement|कथन|assertion|अभिकथन|reason|कारण)\s*[(]?[ivxar\d]{0,4}[)]?\s*[:.)\-]?\s*/i, "")
    .replace(/^\s*[(]?[a-z\divx]{1,4}[).:]\s*/i, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function QuestionExtras({
  question,
  variant,
  showHindi = false,
}: {
  question: QuizQuestion;
  variant: "screen" | "pdf";
  showHindi?: boolean;
}) {
  const isPdf = variant === "pdf";
  const textStyle = isPdf ? { fontSize: "14.5px", lineHeight: 1.6 } : undefined;
  const textClass = isPdf ? undefined : "text-sm leading-relaxed";

  // The model often writes the statements / assertion-reason / passage into
  // the question text AND sends them as separate fields — students saw the
  // question once in large type and again below in small type. A part that
  // is already in the text is not shown a second time.
  const stemKey = compareKey(question.text);
  const inStem = (part: string | null | undefined) => {
    const key = compareKey(part);
    return key.length >= 6 && stemKey.includes(key);
  };
  const statements = (question.statements ?? []).filter((st) => st?.trim() && !inStem(st));
  const sequenceItems = (question.sequenceItems ?? []).filter((it) => !inStem(it.text));
  const flowchartSteps = (question.flowchartSteps ?? []).filter((st) => !inStem(st));
  const columnsInStem =
    Boolean(question.columnI?.length) &&
    [...(question.columnI ?? []), ...(question.columnII ?? [])].every((it) => inStem(it.text));

  const rq = question as RichBilingualQuestion;
  const effectivePassage = (rq.passageEn || question.passage || "").trim();
  const passageHi = showHindi ? (rq.passageHi || "").trim() : "";
  const effectiveAssertion = (rq.assertionEn || question.assertionText || "").trim();
  const assertionHi = showHindi ? (rq.assertionHi || "").trim() : "";
  const effectiveReason = (rq.reasonEn || question.reasonText || "").trim();
  const reasonHi = showHindi ? (rq.reasonHi || "").trim() : "";

  // F-03 / F-13: render the canonical four-column match table on BOTH screen
  // and PDF (previously PDF-only). The structure is taken from explicit columns
  // or parsed from the stem, and label/content are shown as separate columns.
  // Driven by explicit structured columns only (not a stem re-parse) so a match
  // table already written into the stem is never rendered twice.
  const matchColumns = getMatchColumns({
    columnI: question.columnI,
    columnII: question.columnII,
    columnIII: question.columnIII,
  });
  const hasColumns = Boolean(matchColumns) && !columnsInStem;
  const hasTable = Boolean(question.tableHeaders?.length && question.tableRows?.length);
  const hasStatements = statements.length > 0;
  const hasSequence = sequenceItems.length > 0;
  const hasFlowchart = flowchartSteps.length > 0;
  const hasImage = Boolean(question.imageRequired) && !question.imageUrl;
  const hasPassage = !isPdf ? false : Boolean(effectivePassage) && !inStem(effectivePassage);
  const hasAssertionReason =
    isPdf &&
    Boolean(effectiveAssertion && effectiveReason) &&
    !(inStem(effectiveAssertion) && inStem(effectiveReason));
  const hasStatementsFinal = isPdf && hasStatements;

  return (
    <>
      {hasPassage && (
        <div
          style={isPdf ? { ...textStyle, fontStyle: "italic", padding: "8px 12px", border: "1px solid #cbd5e1", marginBottom: "8px" } : undefined}
          className={isPdf ? undefined : "mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm italic dark:border-slate-700 dark:bg-slate-800"}
        >
          <MathText text={effectivePassage} />
          {isPdf && passageHi && passageHi !== effectivePassage && (
            <div style={{ marginTop: "4px", paddingTop: "4px", borderTop: "1px dashed #cbd5e1", fontSize: "12.5px", color: "#334155" }}>
              <MathText text={passageHi} />
            </div>
          )}
        </div>
      )}

            {hasAssertionReason && (
        <div style={isPdf ? { marginBottom: "8px" } : undefined} className={isPdf ? undefined : "mb-3 space-y-2"}>
          <div style={textStyle} className={textClass}>
            <strong>Assertion (A): </strong>
            <MathText text={effectiveAssertion} />
          </div>
          {isPdf && assertionHi && (
            <div style={{ fontSize: "12.5px", color: "#334155", marginBottom: "4px" }}>
              <strong>अभिकथन (A): </strong>
              <MathText text={assertionHi} />
            </div>
          )}
          <div style={textStyle} className={textClass}>
            <strong>Reason (R): </strong>
            <MathText text={effectiveReason} />
          </div>
          {isPdf && reasonHi && (
            <div style={{ fontSize: "12.5px", color: "#334155" }}>
              <strong>कारण (R): </strong>
              <MathText text={reasonHi} />
            </div>
          )}
        </div>
      )}

      {hasImage && (
        <div
          style={
            isPdf
              ? { border: "1px dashed #94a3b8", padding: "10px 12px", marginBottom: "8px", fontSize: "13px", color: "#475569" }
              : undefined
          }
          className={isPdf ? undefined : "mb-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500 dark:border-slate-600 dark:bg-slate-800"}
        >
          <strong>Diagram/Figure: </strong>
          {question.imageDescription || "Refer to the figure described above."}
        </div>
      )}

      {hasFlowchart && (
        <div style={isPdf ? { marginBottom: "8px" } : undefined} className={isPdf ? undefined : "mb-3"}>
          {flowchartSteps.map((step, idx) => (
            <div key={idx} style={textStyle} className={textClass}>
              {idx > 0 && <span style={isPdf ? { display: "block", textAlign: "center" } : undefined} className={isPdf ? undefined : "block text-center text-slate-400"}>↓</span>}
              <MathText text={step} />
            </div>
          ))}
        </div>
      )}

      {hasSequence && (
        <div
          style={isPdf ? { paddingLeft: "12px", marginBottom: "8px" } : undefined}
          className={isPdf ? undefined : "mb-3 space-y-1 pl-3"}
        >
          {sequenceItems.map((item) => (
            <div key={item.label} style={textStyle} className={textClass}>
              <strong>({item.label})</strong> <MathText text={item.text} />
            </div>
          ))}
        </div>
      )}

      {hasStatementsFinal && (
        <div
          style={isPdf ? { paddingLeft: "12px", marginBottom: "8px" } : undefined}
          className={isPdf ? undefined : "mb-3 space-y-1 pl-3"}
        >
          {statements.map((statement, idx) => (
            <div key={idx} style={textStyle} className={textClass}>
              <MathText text={statement} />
            </div>
          ))}
        </div>
      )}

      {hasColumns && matchColumns && (
        <MatchColumnsTable data={matchColumns} variant={variant} />
      )}

      {hasTable && (
        <table
          style={isPdf ? { width: "100%", borderCollapse: "collapse", marginBottom: "8px", border: "1px solid #cbd5e1" } : undefined}
          className={isPdf ? undefined : "mb-3 mt-1 w-full border-collapse border border-slate-200 text-sm dark:border-slate-700"}
        >
          <thead>
            <tr>
              <th
                style={isPdf ? { fontSize: "14px", padding: "4px 6px", border: "1px solid #cbd5e1" } : undefined}
                className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-500 dark:border-slate-700"}
              >
                Option
              </th>
              {question.tableHeaders!.map((header, idx) => (
                <th
                  key={idx}
                  style={isPdf ? { fontSize: "14px", padding: "4px 6px", border: "1px solid #cbd5e1" } : undefined}
                  className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-500 dark:border-slate-700"}
                >
                  <MathText text={header} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {question.tableRows!.map((row, rowIdx) => (
              <tr key={rowIdx}>
                <td
                  style={isPdf ? { fontSize: "14px", padding: "4px 6px", border: "1px solid #cbd5e1", fontWeight: 700 } : undefined}
                  className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-xs font-semibold dark:border-slate-700"}
                >
                  ({String.fromCharCode(65 + rowIdx)})
                </td>
                {row.map((cell, cellIdx) => (
                  <td
                    key={cellIdx}
                    style={isPdf ? { fontSize: "14px", padding: "4px 6px", border: "1px solid #cbd5e1" } : undefined}
                    className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-xs dark:border-slate-700"}
                  >
                    <MathText text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function estimateQuestionHeight(q: QuizQuestion, showHindi: boolean): number {
  const rq = q as RichBilingualQuestion;
  let h = 24;
  const textLen = (rq.textEn || q.text || "").length || 40;
  h += Math.ceil(textLen / 45) * 20;
  if (showHindi && rq.textHi?.trim()) {
    h += Math.ceil(rq.textHi.length / 42) * 18 + 6;
  }

  const passageLen = (rq.passageEn || q.passage || "").length;
  if (passageLen > 0) {
    h += 24 + Math.ceil(passageLen / 45) * 16;
    if (showHindi && rq.passageHi?.trim()) {
      h += Math.ceil(rq.passageHi.length / 42) * 15 + 6;
    }
  }
  const colLen = Math.max(
    rq.columnIBilingual?.length ?? q.columnI?.length ?? 0,
    rq.columnIIBilingual?.length ?? q.columnII?.length ?? 0
  );
  if (colLen > 0) {
    h += 35 + colLen * (showHindi ? 42 : 26);
  }
  if (q.tableHeaders?.length && q.tableRows?.length) {
    h += 35 + q.tableRows.length * 24;
  }
  const stmtLen = rq.statementsBilingual?.length || q.statements?.length || 0;
  if (stmtLen > 0) {
    h += 24 + stmtLen * (showHindi ? 40 : 22);
  }
  if (q.sequenceItems?.length) {
    h += 45;
  }
  if (q.flowchartSteps?.length) {
    h += 50;
  }
  if ((rq.assertionEn || q.assertionText)?.trim() && (rq.reasonEn || q.reasonText)?.trim()) {
    h += showHindi ? 110 : 60;
  }
  if (q.imageRequired) {
    h += 130;
  }

  const isShortOptions = !showHindi && (q.options?.every((opt) => opt.length <= 18) ?? false);
  if (isShortOptions) {
    h += Math.ceil((q.options?.length || 4) / 2) * 26 + 10;
  } else {
    h += (q.options?.length || 4) * (showHindi ? 44 : 28) + 10;
  }

  return h;
}

interface QuestionPage {
  pageIndex: number;
  subject: string;
  left: (QuizQuestion & { globalIndex: number })[];
  right: (QuizQuestion & { globalIndex: number })[];
}

function partitionQuestionsIntoPages(questions: QuizQuestion[], showHindi: boolean): QuestionPage[] {
  const pages: QuestionPage[] = [];
  const MAX_COL_HEIGHT = 860;
  const SUBJECT_HEADER_HEIGHT = 45;

  const subjectMap = new Map<string, (QuizQuestion & { globalIndex: number })[]>();
  questions.forEach((q, idx) => {
    const list = subjectMap.get(q.subject) || [];
    list.push({ ...q, globalIndex: idx + 1 });
    subjectMap.set(q.subject, list);
  });

  subjectMap.forEach((subjQuestions, subjectName) => {
    let currentPage: QuestionPage = {
      pageIndex: pages.length + 1,
      subject: subjectName,
      left: [],
      right: [],
    };
    let currentCol: "left" | "right" = "left";
    let currentLeftHeight = SUBJECT_HEADER_HEIGHT;
    let currentRightHeight = SUBJECT_HEADER_HEIGHT;

    subjQuestions.forEach((q) => {
      if (showHindi) {
        const rowHeight =
          Math.max(estimateQuestionHeight(q, false), Math.round(estimateQuestionHeight(q, true) * 0.65)) + 16;
        if (currentLeftHeight + rowHeight <= MAX_COL_HEIGHT || currentPage.left.length === 0) {
          currentPage.left.push(q);
          currentLeftHeight += rowHeight;
        } else {
          pages.push(currentPage);
          currentPage = {
            pageIndex: pages.length + 1,
            subject: subjectName,
            left: [q],
            right: [],
          };
          currentLeftHeight = SUBJECT_HEADER_HEIGHT + rowHeight;
        }
        return;
      }

      const qHeight = estimateQuestionHeight(q, false);

      if (currentCol === "left") {
        if (currentLeftHeight + qHeight <= MAX_COL_HEIGHT || currentPage.left.length === 0) {
          currentPage.left.push(q);
          currentLeftHeight += qHeight;
        } else {
          currentCol = "right";
          currentPage.right.push(q);
          currentRightHeight += qHeight;
        }
      } else {
        if (currentRightHeight + qHeight <= MAX_COL_HEIGHT || currentPage.right.length === 0) {
          currentPage.right.push(q);
          currentRightHeight += qHeight;
        } else {
          pages.push(currentPage);
          currentPage = {
            pageIndex: pages.length + 1,
            subject: subjectName,
            left: [q],
            right: [],
          };
          currentCol = "left";
          currentLeftHeight = SUBJECT_HEADER_HEIGHT + qHeight;
          currentRightHeight = SUBJECT_HEADER_HEIGHT;
        }
      }
    });

    if (currentPage.left.length > 0 || currentPage.right.length > 0) {
      pages.push(currentPage);
    }
  });

  return pages;
}

function estimateSolutionHeight(q: QuizQuestion, showHindi: boolean): number {
  const rq = q as RichBilingualQuestion;
  const charsPerLine = showHindi ? 42 : 36;
  const optEn = rq.optionsEn?.[q.correctIndex] ?? q.options[q.correctIndex] ?? "";
  const headerLen = 18 + optEn.length;
  let h = 10 + Math.ceil(headerLen / charsPerLine) * 16;

  if (rq.conceptEn) {
    h += Math.ceil((rq.conceptEn.length + 10) / charsPerLine) * 15 + 6;
  }

  if (q.explanationSteps?.length) {
    h += q.explanationSteps.reduce(
      (sum, step) => sum + Math.max(18, Math.ceil((step?.length || 36) / charsPerLine) * 16 + 4),
      0
    );
  } else {
    const solLen = (rq.solutionEn || q.explanation || "").length || 50;
    h += Math.max(24, Math.ceil(solLen / charsPerLine) * 16 + 4);
  }

  const distractors = rq.distractorAnalysis ?? [];
  for (const d of distractors) {
    if (d.reasonEn) {
      h += Math.ceil((d.reasonEn.length + 14) / charsPerLine) * 15 + 3;
    }
  }

  if (rq.ncertReference || rq.pyqConceptRef) {
    const refLen = [rq.ncertReference, rq.pyqConceptRef].filter(Boolean).join(" · ").length;
    h += Math.ceil(refLen / charsPerLine) * 14 + 6;
  }

  if (showHindi && rq.solutionHi?.trim()) {
    h += Math.max(24, Math.ceil(rq.solutionHi.length / 42) * 15 + 8);
  }
  return h + 18;
}

interface SolutionPage {
  pageIndex: number;
  hasAnswerKey: boolean;
  left: (QuizQuestion & { globalIndex: number })[];
  right: (QuizQuestion & { globalIndex: number })[];
}

function partitionSolutionsIntoPages(questions: QuizQuestion[], showHindi: boolean): SolutionPage[] {
  const pages: SolutionPage[] = [];
  const MAX_COL_HEIGHT = 820;
  const ANSWER_KEY_HEIGHT = Math.max(100, Math.ceil(questions.length / 8) * 20 + 68);

  const indexedQuestions = questions.map((q, idx) => ({ ...q, globalIndex: idx + 1 }));

  let currentPage: SolutionPage = {
    pageIndex: 1,
    hasAnswerKey: true,
    left: [],
    right: [],
  };
  let currentCol: "left" | "right" = "left";
  let currentLeftHeight = ANSWER_KEY_HEIGHT;
  let currentRightHeight = ANSWER_KEY_HEIGHT;

  indexedQuestions.forEach((q) => {
    if (showHindi) {
      const rowHeight = Math.max(estimateSolutionHeight(q, false), estimateSolutionHeight(q, true)) + 12;
      if (currentLeftHeight + rowHeight <= MAX_COL_HEIGHT || currentPage.left.length === 0) {
        currentPage.left.push(q);
        currentLeftHeight += rowHeight;
      } else {
        pages.push(currentPage);
        currentPage = {
          pageIndex: pages.length + 1,
          hasAnswerKey: false,
          left: [q],
          right: [],
        };
        currentLeftHeight = rowHeight;
      }
      return;
    }

    const sHeight = estimateSolutionHeight(q, false);

    if (currentCol === "left") {
      if (currentLeftHeight + sHeight <= MAX_COL_HEIGHT || currentPage.left.length === 0) {
        currentPage.left.push(q);
        currentLeftHeight += sHeight;
      } else {
        currentCol = "right";
        currentPage.right.push(q);
        currentRightHeight += sHeight;
      }
    } else {
      if (currentRightHeight + sHeight <= MAX_COL_HEIGHT || currentPage.right.length === 0) {
        currentPage.right.push(q);
        currentRightHeight += sHeight;
      } else {
        pages.push(currentPage);
        currentPage = {
          pageIndex: pages.length + 1,
          hasAnswerKey: false,
          left: [q],
          right: [],
        };
        currentCol = "left";
        currentLeftHeight = sHeight;
        currentRightHeight = 0;
      }
    }
  });

  if (currentPage.left.length > 0 || currentPage.right.length > 0) {
    pages.push(currentPage);
  }

  return pages;
}

function PdfWatermark() {
  return (
    <div
      style={{
        position: "absolute",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%) rotate(-30deg)",
        opacity: 0.04,
        pointerEvents: "none",
        textAlign: "center",
        zIndex: 0,
        userSelect: "none",
        width: "500px",
      }}
    >
      <img
        src="/atomic-logo.png"
        alt=""
        crossOrigin="anonymous"
        style={{ width: "160px", height: "auto", margin: "0 auto 12px", display: "block" }}
      />
      <div
        style={{
          fontSize: "32px",
          fontWeight: 800,
          letterSpacing: "4px",
          color: "#000000",
          fontFamily: '"Times New Roman", Times, serif',
        }}
      >
        ATOMIC PATHSHALA
      </div>
    </div>
  );
}

function PdfPageHeader({
  title,
  subtitle,
  quizId,
}: {
  title: string;
  subtitle: string;
  quizId: string;
}) {
  return (
    <div
      style={{
        zIndex: 1,
        borderBottom: "1.5px solid #000000",
        paddingBottom: "8px",
        marginBottom: "14px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <img
          src="/atomic-logo.png"
          alt="Atomic Pathshala"
          crossOrigin="anonymous"
          style={{ height: "32px", width: "auto" }}
        />
        <div>
          <div style={{ fontSize: "14px", fontWeight: 800, letterSpacing: "0.5px", color: "#0f172a" }}>
            ATOMIC PATHSHALA
          </div>
          <div style={{ fontSize: "11px", color: "#64748b" }}>{subtitle}</div>
        </div>
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: "13px", fontWeight: 700, color: "#0f172a" }}>{title}</div>
        <div style={{ fontSize: "11px", color: "#64748b" }}>Quiz ID: {quizId || "—"}</div>
      </div>
    </div>
  );
}

function PdfPageFooter({
  quizId,
  currentPage,
  totalPages,
}: {
  quizId: string;
  currentPage: number;
  totalPages: number;
}) {
  return (
    <div
      style={{
        zIndex: 1,
        borderTop: "1px solid #cbd5e1",
        paddingTop: "6px",
        marginTop: "8px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        fontSize: "11px",
        color: "#64748b",
      }}
    >
      <span>Quiz ID: {quizId || "—"}</span>
      <span style={{ fontWeight: 600 }}>Atomic Pathshala — Target NEET</span>
      <span>
        Page {currentPage} of {totalPages}
      </span>
    </div>
  );
}

function PdfQuestionBlock({
  q,
  globalIndex,
  showHindi,
}: {
  q: QuizQuestion & { globalIndex: number };
  globalIndex: number;
  showHindi: boolean;
}) {
  const rq = q as RichBilingualQuestion;
  const stemEn = (rq.textEn || q.text || "").trim();
  const stemHi = showHindi ? (rq.textHi || "").trim() : "";
  const optsEn = rq.optionsEn && rq.optionsEn.length === 4 ? rq.optionsEn : q.options;
  const optsHi = showHindi && rq.optionsHi && rq.optionsHi.length === 4 ? rq.optionsHi : undefined;
  const hasBilingualStatements = Boolean(rq.statementsBilingual?.length);
  const hasBilingualColumns = Boolean(rq.columnIBilingual?.length && rq.columnIIBilingual?.length);
  const assertionEn = (rq.assertionEn || q.assertionText || "").trim();
  const reasonEn = (rq.reasonEn || q.reasonText || "").trim();
  const assertionHi = (rq.assertionHi || "").trim();
  const reasonHi = (rq.reasonHi || "").trim();
  const passageEn = (rq.passageEn || q.passage || "").trim();
  const passageHi = (rq.passageHi || "").trim();
  const hasExtrasOnly =
    Boolean(q.sequenceItems?.length) ||
    Boolean(q.flowchartSteps?.length) ||
    Boolean(q.tableHeaders?.length && q.tableRows?.length) ||
    (Boolean(q.imageRequired) && !q.imageUrl);

  if (showHindi) {
    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          columnGap: "20px",
          borderBottom: "1px solid #e2e8f0",
          paddingBottom: "12px",
          marginBottom: "14px",
          fontSize: "12.5px",
          lineHeight: 1.48,
          overflowWrap: "break-word",
          wordBreak: "normal",
        }}
      >
        {/* LEFT COLUMN: ENGLISH */}
        <div style={{ borderRight: "1px solid #cbd5e1", paddingRight: "10px" }}>
          <div style={{ display: "flex", gap: "6px", alignItems: "flex-start" }}>
            <strong style={{ minWidth: "22px", color: "#0f172a" }}>{globalIndex}.</strong>
            <div style={{ flex: 1 }}>
              {passageEn && (
                <div style={{ fontStyle: "italic", padding: "6px 8px", border: "1px solid #cbd5e1", marginBottom: "5px", fontSize: "11.5px" }}>
                  <MathText text={passageEn} />
                </div>
              )}
              {stemEn && <MathText text={stemEn} />}
              {assertionEn && reasonEn && (
                <div style={{ marginTop: "4px", fontSize: "12px" }}>
                  <div><strong>Assertion (A):</strong> <MathText text={assertionEn} /></div>
                  <div><strong>Reason (R):</strong> <MathText text={reasonEn} /></div>
                </div>
              )}
              {hasBilingualStatements && (
                <div style={{ marginTop: "4px", paddingLeft: "6px", fontSize: "12px" }}>
                  {rq.statementsBilingual!.map((st, idx) => (
                    <div key={idx} style={{ marginBottom: "2px" }}>
                      <strong>Statement {st.label || idx + 1}:</strong> <MathText text={st.en} />
                    </div>
                  ))}
                </div>
              )}
              {hasBilingualColumns && (
                <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "5px", fontSize: "11.5px", border: "1px solid #cbd5e1" }}>
                  <thead>
                    <tr>
                      <th colSpan={2} style={{ textAlign: "center", padding: "2px 4px", border: "1px solid #cbd5e1" }}>Column I</th>
                      <th colSpan={2} style={{ textAlign: "center", padding: "2px 4px", border: "1px solid #cbd5e1" }}>Column II</th>
                      {q.columnIII?.length ? (
                        <th colSpan={2} style={{ textAlign: "center", padding: "2px 4px", border: "1px solid #cbd5e1" }}>Column III</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rq.columnIBilingual!.map((c1, idx) => {
                      const c2 = rq.columnIIBilingual![idx];
                      const c3 = q.columnIII?.[idx];
                      return (
                        <tr key={idx}>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                            {c1.label ? `(${c1.label})` : ""}
                          </td>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                            <MathText text={c1.en} />
                          </td>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                            {c2?.label ? `(${c2.label})` : ""}
                          </td>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                            {c2 ? <MathText text={c2.en} /> : null}
                          </td>
                          {q.columnIII?.length ? (
                            <>
                              <td style={{ padding: "2px 4px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                                {c3?.label ? `(${c3.label})` : ""}
                              </td>
                              <td style={{ padding: "2px 4px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                                {c3 ? <MathText text={c3.text} /> : null}
                              </td>
                            </>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {q.imageUrl && (
                <div style={{ marginTop: "5px", textAlign: "center" }}>
                  <img src={q.imageUrl} alt={q.imageAlt || "Question diagram"} style={{ maxHeight: "140px", maxWidth: "100%", objectFit: "contain" }} />
                </div>
              )}
              {((!hasBilingualStatements && !hasBilingualColumns && !(assertionEn && reasonEn)) || hasExtrasOnly) && (
                <QuestionExtras question={q} variant="pdf" showHindi={false} />
              )}
            </div>
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: optsEn.every((opt) => opt.length <= 16) ? "1fr 1fr" : "1fr",
              columnGap: "8px",
              rowGap: "3px",
              marginTop: "6px",
              fontSize: "12px",
              paddingLeft: "26px",
            }}
          >
            {optsEn.map((opt, i) => (
              <div key={i} style={{ display: "flex", gap: "4px" }}>
                <span style={{ fontWeight: 600, color: "#334155" }}>({String.fromCharCode(65 + i)})</span>
                <span><MathText text={opt} /></span>
              </div>
            ))}
          </div>
        </div>

        {/* RIGHT COLUMN: HINDI */}
        <div style={{ paddingLeft: "4px", color: "#1e293b" }}>
          <div style={{ display: "flex", gap: "6px", alignItems: "flex-start" }}>
            <strong style={{ minWidth: "22px", color: "#0f172a" }}>{globalIndex}.</strong>
            <div style={{ flex: 1 }}>
              {(passageHi || passageEn) && (
                <div style={{ fontStyle: "italic", padding: "6px 8px", border: "1px solid #cbd5e1", marginBottom: "5px", fontSize: "11.5px" }}>
                  <MathText text={passageHi || passageEn} />
                </div>
              )}
              <MathText text={stemHi || stemEn} />
              {(assertionHi || assertionEn) && (reasonHi || reasonEn) && (
                <div style={{ marginTop: "4px", fontSize: "12px" }}>
                  <div><strong>अभिकथन (A):</strong> <MathText text={assertionHi || assertionEn} /></div>
                  <div><strong>कारण (R):</strong> <MathText text={reasonHi || reasonEn} /></div>
                </div>
              )}
              {hasBilingualStatements && (
                <div style={{ marginTop: "4px", paddingLeft: "6px", fontSize: "12px" }}>
                  {rq.statementsBilingual!.map((st, idx) => (
                    <div key={idx} style={{ marginBottom: "2px" }}>
                      <strong>कथन {st.label || idx + 1}:</strong> <MathText text={st.hi?.trim() || st.en} />
                    </div>
                  ))}
                </div>
              )}
              {hasBilingualColumns && (
                <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "5px", fontSize: "11.5px", border: "1px solid #cbd5e1" }}>
                  <thead>
                    <tr>
                      <th colSpan={2} style={{ textAlign: "center", padding: "2px 4px", border: "1px solid #cbd5e1" }}>स्तंभ I</th>
                      <th colSpan={2} style={{ textAlign: "center", padding: "2px 4px", border: "1px solid #cbd5e1" }}>स्तंभ II</th>
                      {q.columnIII?.length ? (
                        <th colSpan={2} style={{ textAlign: "center", padding: "2px 4px", border: "1px solid #cbd5e1" }}>स्तंभ III</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rq.columnIBilingual!.map((c1, idx) => {
                      const c2 = rq.columnIIBilingual![idx];
                      const c3 = q.columnIII?.[idx];
                      return (
                        <tr key={idx}>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                            {c1.label ? `(${c1.label})` : ""}
                          </td>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                            <MathText text={c1.hi?.trim() || c1.en} />
                          </td>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                            {c2?.label ? `(${c2.label})` : ""}
                          </td>
                          <td style={{ padding: "2px 4px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                            {c2 ? <MathText text={c2.hi?.trim() || c2.en} /> : null}
                          </td>
                          {q.columnIII?.length ? (
                            <>
                              <td style={{ padding: "2px 4px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                                {c3?.label ? `(${c3.label})` : ""}
                              </td>
                              <td style={{ padding: "2px 4px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                                {c3 ? <MathText text={c3.text} /> : null}
                              </td>
                            </>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {q.imageUrl && (
                <div style={{ marginTop: "5px", textAlign: "center" }}>
                  <img src={q.imageUrl} alt={q.imageAlt || "Question diagram"} style={{ maxHeight: "140px", maxWidth: "100%", objectFit: "contain" }} />
                </div>
              )}
              {hasExtrasOnly && <QuestionExtras question={q} variant="pdf" showHindi={false} />}
            </div>
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: (optsHi ?? optsEn).every((opt) => opt.length <= 16) ? "1fr 1fr" : "1fr",
              columnGap: "8px",
              rowGap: "3px",
              marginTop: "6px",
              fontSize: "12px",
              paddingLeft: "26px",
            }}
          >
            {(optsHi ?? optsEn).map((opt, i) => (
              <div key={i} style={{ display: "flex", gap: "4px", alignItems: "flex-start" }}>
                <span style={{ fontWeight: 600, color: "#334155", flexShrink: 0, whiteSpace: "nowrap" }}>({String.fromCharCode(65 + i)})</span>
                <span style={{ minWidth: 0, flex: 1 }}><MathText text={opt} /></span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ marginBottom: "18px", fontSize: "13.5px", lineHeight: 1.5, overflowWrap: "break-word", wordBreak: "normal" }}>
      <div style={{ display: "flex", gap: "6px", alignItems: "flex-start" }}>
        <strong style={{ minWidth: "22px", color: "#0f172a" }}>{globalIndex}.</strong>
        <div style={{ flex: 1 }}>
          {stemEn && <MathText text={stemEn} />}
          {stemHi && stemHi !== stemEn && (
            <div style={{ marginTop: "3px", fontSize: "12.5px", color: "#334155" }}>
              <MathText text={stemHi} />
            </div>
          )}
          {hasBilingualStatements && (
            <div style={{ marginTop: "4px", paddingLeft: "8px", fontSize: "12.5px" }}>
              {rq.statementsBilingual!.map((st, idx) => (
                <div key={idx} style={{ marginBottom: "4px" }}>
                  <div><strong>Statement {st.label || idx + 1}:</strong> <MathText text={st.en} /></div>
                  {showHindi && st.hi?.trim() && (
                    <div style={{ color: "#334155" }}><strong>कथन {st.label || idx + 1}:</strong> <MathText text={st.hi} /></div>
                  )}
                </div>
              ))}
            </div>
          )}
          {hasBilingualColumns && (
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "6px", fontSize: "12px", border: "1px solid #cbd5e1" }}>
              <thead>
                <tr>
                  <th colSpan={2} style={{ textAlign: "center", padding: "3px 6px", border: "1px solid #cbd5e1" }}>Column I</th>
                  <th colSpan={2} style={{ textAlign: "center", padding: "3px 6px", border: "1px solid #cbd5e1" }}>Column II</th>
                </tr>
              </thead>
              <tbody>
                {rq.columnIBilingual!.map((c1, idx) => {
                  const c2 = rq.columnIIBilingual![idx];
                  return (
                    <tr key={idx}>
                      <td style={{ padding: "3px 6px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                        {c1.label ? `(${c1.label})` : ""}
                      </td>
                      <td style={{ padding: "3px 6px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                        <div><MathText text={c1.en} /></div>
                        {showHindi && c1.hi?.trim() && <div style={{ color: "#475569", fontSize: "11.5px" }}><MathText text={c1.hi} /></div>}
                      </td>
                      <td style={{ padding: "3px 6px", verticalAlign: "top", fontWeight: 700, textAlign: "center", border: "1px solid #cbd5e1", whiteSpace: "nowrap" }}>
                        {c2?.label ? `(${c2.label})` : ""}
                      </td>
                      <td style={{ padding: "3px 6px", verticalAlign: "top", border: "1px solid #cbd5e1" }}>
                        {c2 && (
                          <>
                            <div><MathText text={c2.en} /></div>
                            {showHindi && c2.hi?.trim() && <div style={{ color: "#475569", fontSize: "11.5px" }}><MathText text={c2.hi} /></div>}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {!hasBilingualStatements && !hasBilingualColumns && (
            <QuestionExtras question={q} variant="pdf" showHindi={showHindi} />
          )}
        </div>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: !optsHi && optsEn.every((opt) => opt.length <= 18) ? "1fr 1fr" : "1fr",
          columnGap: "10px",
          rowGap: "4px",
          marginTop: "6px",
          fontSize: "13px",
          paddingLeft: "26px",
        }}
      >
        {optsEn.map((opt, i) => {
          const hiOpt = optsHi?.[i]?.trim();
          return (
            <div key={i} style={{ display: "flex", gap: "4px", alignItems: "flex-start" }}>
              <span style={{ fontWeight: 600, color: "#334155", flexShrink: 0, whiteSpace: "nowrap" }}>({String.fromCharCode(65 + i)})</span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <MathText text={opt} />
                {hiOpt && hiOpt !== opt.trim() && (
                  <span style={{ display: "block", fontSize: "12px", color: "#475569" }}>
                    <MathText text={hiOpt} />
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PdfSolutionBlock({
  q,
  globalIndex,
  showHindi,
}: {
  q: QuizQuestion & { globalIndex: number };
  globalIndex: number;
  showHindi: boolean;
}) {
  const rq = q as RichBilingualQuestion;
  const solEn = rq.solutionEn || q.explanation || "Detailed solution not available.";
  const solHi = showHindi ? (rq.solutionHi || "").trim() : "";
  const correctLetter = String.fromCharCode(65 + Math.max(0, Math.min(3, q.correctIndex ?? 0)));
  const distractors = rq.distractorAnalysis ?? [];
  const ncertRef = [rq.ncertReference, rq.pyqConceptRef].filter(Boolean).join(" · ");

  if (showHindi) {
    const optEn = rq.optionsEn?.[q.correctIndex] ?? q.options[q.correctIndex] ?? "";
    const optHi = rq.optionsHi?.[q.correctIndex] ?? optEn;
    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          columnGap: "20px",
          borderBottom: "1px solid #e2e8f0",
          paddingBottom: "10px",
          marginBottom: "12px",
          fontSize: "12px",
          lineHeight: 1.48,
          overflowWrap: "break-word",
          wordBreak: "normal",
        }}
      >
        <div style={{ borderRight: "1px solid #cbd5e1", paddingRight: "10px" }}>
          <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: "3px" }}>
            <span>Q{globalIndex}. </span>
            <span style={{ color: "#15803d" }}>
              Correct: ({correctLetter}) {optEn ? `— ${optEn}` : ""}
            </span>
          </div>
          {rq.conceptEn && (
            <div style={{ fontSize: "11px", color: "#1d4ed8", marginBottom: "3px" }}>
              <strong>Concept:</strong> <MathText text={rq.conceptEn} />
            </div>
          )}
          <div style={{ color: "#334155", paddingLeft: "6px", borderLeft: "2px solid #e2e8f0" }}>
            {q.explanationSteps?.length ? (
              <ol style={{ paddingLeft: "14px", margin: 0 }}>
                {q.explanationSteps.map((step, idx) => (
                  <li key={idx} style={{ marginBottom: "2px" }}>
                    <MathText text={step} />
                  </li>
                ))}
              </ol>
            ) : (
              <MathText text={solEn} />
            )}
          </div>
          {distractors.some((d) => d.reasonEn) && (
            <ul style={{ marginTop: "4px", paddingLeft: "16px", fontSize: "11px", color: "#475569" }}>
              {distractors.filter((d) => d.reasonEn).map((d, i) => (
                <li key={i}><strong>Option ({d.label}):</strong> <MathText text={d.reasonEn} /></li>
              ))}
            </ul>
          )}
          {ncertRef && <div style={{ marginTop: "3px", fontSize: "10.5px", color: "#64748b" }}>{ncertRef}</div>}
        </div>
        <div style={{ paddingLeft: "4px" }}>
          <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: "3px" }}>
            <span>प्रश्न {globalIndex}. </span>
            <span style={{ color: "#15803d" }}>
              सही उत्तर: ({correctLetter}) {optHi ? `— ${optHi}` : ""}
            </span>
          </div>
          {rq.conceptHi && (
            <div style={{ fontSize: "11px", color: "#1d4ed8", marginBottom: "3px" }}>
              <strong>अवधारणा:</strong> <MathText text={rq.conceptHi} />
            </div>
          )}
          <div style={{ color: "#334155", paddingLeft: "6px", borderLeft: "2px solid #fde68a" }}>
            <MathText text={solHi || solEn} />
          </div>
          {distractors.some((d) => d.reasonHi) && (
            <ul style={{ marginTop: "4px", paddingLeft: "16px", fontSize: "11px", color: "#475569" }}>
              {distractors.filter((d) => d.reasonHi).map((d, i) => (
                <li key={i}><strong>विकल्प ({d.label}):</strong> <MathText text={d.reasonHi!} /></li>
              ))}
            </ul>
          )}
          {ncertRef && <div style={{ marginTop: "3px", fontSize: "10.5px", color: "#64748b" }}>{ncertRef}</div>}
        </div>
      </div>
    );
  }

  return (
    <div style={{ marginBottom: "14px", fontSize: "13px", lineHeight: 1.5, wordBreak: "break-word" }}>
      <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: "4px" }}>
        <span>Q{globalIndex}. </span>
        <span style={{ color: "#15803d" }}>
          Correct: ({correctLetter}) {q.options[q.correctIndex] ? `— ${q.options[q.correctIndex]}` : ""}
        </span>
      </div>
      {rq.conceptEn && (
        <div style={{ fontSize: "11.5px", color: "#1d4ed8", marginBottom: "3px" }}>
          <strong>Concept:</strong> <MathText text={rq.conceptEn} />
        </div>
      )}
      <div style={{ color: "#334155", paddingLeft: "8px", borderLeft: "2px solid #e2e8f0" }}>
        {q.explanationSteps?.length ? (
          <ol style={{ paddingLeft: "16px", margin: 0 }}>
            {q.explanationSteps.map((step, idx) => (
              <li key={idx} style={{ marginBottom: "2px" }}>
                <MathText text={step} />
              </li>
            ))}
          </ol>
        ) : (
          <MathText text={solEn} />
        )}
        {distractors.some((d) => d.reasonEn) && (
          <ul style={{ marginTop: "4px", paddingLeft: "16px", fontSize: "11.5px", color: "#475569" }}>
            {distractors.filter((d) => d.reasonEn).map((d, i) => (
              <li key={i}><strong>Option ({d.label}):</strong> <MathText text={d.reasonEn} /></li>
            ))}
          </ul>
        )}
        {ncertRef && <div style={{ marginTop: "3px", fontSize: "11px", color: "#64748b" }}>{ncertRef}</div>}
      </div>
    </div>
  );
}

export function QuizMode({ onClose, showInstantFeedback = true, initialMode }: QuizModeProps) {
  const [stage, setStage] = useState<QuizStage>(
    initialMode === "topic"
      ? "topicForm"
      : initialMode === "subject"
        ? "subjectForm"
        : initialMode === "pyq"
          ? "pyqForm"
          : initialMode === "ncert"
            ? "ncertForm"
            : "modeSelect"
  );
  const [subject, setSubject] = useState<QuizSubject>("Biology");
  const [quizLanguage, setQuizLanguage] = useState<QuizLanguage>(() => readStoredPracticeLanguage());
  const [subjectLevel, setSubjectLevel] = useState<QuizLevel>("Mixed");
  const [subjectFormat, setSubjectFormat] = useState<QuestionType | "">("");
  const [topicSubject, setTopicSubject] =
    useState<Exclude<QuizSubject, "Full NEET">>("Biology");
  const [topicText, setTopicText] = useState("");
  const [customTopicText, setCustomTopicText] = useState("");
  const [topicLanguage, setTopicLanguage] = useState<QuizLanguage>(() => readStoredPracticeLanguage());
  const [topicLevel, setTopicLevel] = useState<QuizLevel>("Mixed");
  const [topicFormat, setTopicFormat] = useState<QuestionType | "">("");
  const [topicQuestionCount, setTopicQuestionCount] = useState(10);
  const [pyqSubject, setPyqSubject] = useState<PyqSubjectOption>("Biology");
  const [pyqYear, setPyqYear] = useState<string>("all");
  const [pyqQuestionCount, setPyqQuestionCount] = useState(10);
  const [ncertSubject, setNcertSubject] = useState<"Biology" | "Physics" | "Chemistry">("Biology");
  const [ncertChapter, setNcertChapter] = useState<string>("");
  const [ncertLanguage, setNcertLanguage] = useState<QuizLanguage>(() => readStoredPracticeLanguage());
  const [ncertLevel, setNcertLevel] = useState<QuizLevel>("Mixed");
  const [ncertFormat, setNcertFormat] = useState<QuestionType | "">("");
  const [ncertQuestionCount, setNcertQuestionCount] = useState(15);
  const [ncertSearchQuery, setNcertSearchQuery] = useState("");
  const [activeLanguage, setActiveLanguage] = useState<QuizLanguage>("hi");
  const [isSwitchingLanguage, setIsSwitchingLanguage] = useState(false);
  const [activeLevel, setActiveLevel] = useState<QuizLevel>("Mixed");
  const [activeChapter, setActiveChapter] = useState<string | undefined>(undefined);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [entries, setEntries] = useState<QuizConfigEntry[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answersByIndex, setAnswersByIndex] = useState<Record<number, QuizAnswer>>({});
  const [totalRemaining, setTotalRemaining] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [testName, setTestName] = useState("");
  const [quizId, setQuizId] = useState("");
  const [dbQuizId, setDbQuizId] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const dbQuizIdRef = useRef<string | null>(null);
  const attemptIdRef = useRef<string | null>(null);
  const questionStartTimeRef = useRef<number>(Date.now());
  const resultSubmittedRef = useRef(false);
  const reviewRef = useRef<HTMLDivElement>(null);
  const pdfContainerRef = useRef<HTMLDivElement>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const currentQuestion = questions[currentIndex] ?? null;
  const isLastQuestion = currentIndex === questions.length - 1;

  // A running quiz is kept on this device, so a refresh reopens it on the
  // same question with the answers given so far (and the clock still running).
  const activeKey = typeof window === "undefined" ? "" : `ap:quiz-active:${window.location.pathname}`;
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || !activeKey) return;
    restoredRef.current = true;
    try {
      const raw = window.localStorage.getItem(activeKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        testName: string; quizId: string; level: QuizLevel; chapter?: string;
        language?: QuizLanguage;
        questions: QuizQuestion[]; entries: QuizConfigEntry[]; answers: Record<number, QuizAnswer>;
        index: number; deadline: number; dbQuizId: string | null; attemptId: string | null;
      };
      if (!saved.questions?.length) return;
      setTestName(saved.testName);
      setQuizId(saved.quizId);
      setActiveLevel(saved.level);
      setActiveChapter(saved.chapter);
      if (saved.language) setActiveLanguage(saved.language);
      setQuestions(saved.questions);
      setEntries(saved.entries);
      setAnswersByIndex(saved.answers || {});
      setCurrentIndex(Math.min(Math.max(0, saved.index || 0), saved.questions.length - 1));
      setDbQuizId(saved.dbQuizId);
      dbQuizIdRef.current = saved.dbQuizId;
      setAttemptId(saved.attemptId);
      attemptIdRef.current = saved.attemptId;
      resultSubmittedRef.current = false;
      setTotalRemaining(Math.max(0, Math.round((saved.deadline - Date.now()) / 1000)));
      setStage("active");
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  const deadlineRef = useRef(0);
  useEffect(() => {
    if (!activeKey) return;
    try {
      if (stage !== "active") {
        // Finished or left: nothing to resume.
        if (stage !== "loading" && restoredRef.current) window.localStorage.removeItem(activeKey);
        return;
      }
      if (!deadlineRef.current || Math.abs(deadlineRef.current - (Date.now() + totalRemaining * 1000)) > 5000) {
        deadlineRef.current = Date.now() + totalRemaining * 1000;
      }
      window.localStorage.setItem(
        activeKey,
        JSON.stringify({
          testName, quizId, level: activeLevel, chapter: activeChapter, language: activeLanguage, questions, entries,
          answers: answersByIndex, index: currentIndex, deadline: deadlineRef.current, dbQuizId, attemptId,
        })
      );
    } catch {}
    // totalRemaining ticks every second; the deadline is written once (re-synced only if it drifts).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, stage, activeLanguage, currentIndex, answersByIndex, questions, attemptId, dbQuizId]);

  useEffect(() => {
    questionStartTimeRef.current = Date.now();
  }, [currentIndex]);

  const orderedAnswers = useMemo<QuizAnswer[]>(
    () =>
      questions.map(
        (q, idx) =>
          answersByIndex[idx] ?? {
            questionId: q.id,
            selectedIndex: null,
            correct: false,
            timeTakenSeconds: 0,
          }
      ),
    [questions, answersByIndex]
  );

  const inflightGenerateRef = useRef(false);

  const runQuizRequest = useCallback(
    async (url: string, body: Record<string, unknown>, originStage: QuizStage = "modeSelect") => {
      if (inflightGenerateRef.current) return;
      inflightGenerateRef.current = true;
      attemptIdRef.current = null;
      setAttemptId(null);
      dbQuizIdRef.current = null;
      setDbQuizId(null);
      setStage("loading");
      setError(null);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 75_000);
      try {
        const idempotencyKey =
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, idempotencyKey }),
          signal: controller.signal,
        });
        const rawText = await response.text();
        let data: {
          language?: string;
          questions?: QuizQuestion[];
          entries?: QuizConfigEntry[];
          quizId?: string;
          generationJobId?: string;
          error?: string;
          code?: string;
          retryAvailable?: boolean;
        } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as typeof data) : {};
        } catch {
          data = {};
        }
        if (!response.ok || !data.questions?.length || !data.entries?.length) {
          setError(data.error ?? "Question generation is temporarily unavailable. Please try again.");
          setStage(originStage);
          return;
        }
        const respLang = normalizePracticeLanguage(data.language ?? body.language);
        // Sync active display language with the validated server response language
        setActiveLanguage(respLang ?? "hi");
        if (respLang) {
          writeStoredPracticeLanguage(respLang);
        }
        setQuestions(data.questions);
        setEntries(data.entries);
        setAnswersByIndex({});
        setCurrentIndex(0);
        questionStartTimeRef.current = Date.now();

        const activeDbQuizId = data.quizId || null;
        setDbQuizId(activeDbQuizId);
        dbQuizIdRef.current = activeDbQuizId;

        // Initialize attempt record for real-time answer persistence
        try {
          const subjectSet = new Set(data.questions.map((q) => q.subject));
          const attemptSubjectLabel = subjectSet.size === 1 ? Array.from(subjectSet)[0] : "Full NEET";
          const initRes = await fetch("/api/ai-chat/quiz/attempt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "start",
              quizId: activeDbQuizId,
              subject: attemptSubjectLabel,
              topic: typeof body.topic === "string" ? body.topic : undefined,
              totalQuestions: data.questions.length,
            }),
          });
          if (initRes.ok) {
            const initJson = await initRes.json();
            if (initJson.attemptId) {
              setAttemptId(initJson.attemptId);
              attemptIdRef.current = initJson.attemptId;
            }
          }
        } catch (initErr) {
          console.warn("[Attempt init error]", initErr);
        }

        const totalSeconds = data.entries.reduce(
          (sum, entry) => sum + entry.questionCount * entry.timerSeconds,
          0
        );
        setTotalRemaining(totalSeconds);
        setStage("active");
      } catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        setError(
          isAbort
            ? "Generation took too long and timed out. Please try again."
            : "Network error. Please try again."
        );
        setStage(originStage);
      } finally {
        clearTimeout(timeoutId);
        inflightGenerateRef.current = false;
      }
    },
    []
  );
  const switchQuizLanguage = useCallback(
    async (targetLang: QuizLanguage) => {
      if (targetLang === activeLanguage || isSwitchingLanguage) return;
      const canonicalIds = questions.map(
        (q) => (q as RichBilingualQuestion).canonicalId || q.id
      );
      if (canonicalIds.length === 0) return;
      setIsSwitchingLanguage(true);
      setError(null);
      try {
        const res = await fetch("/api/ai-chat/quiz/language", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ canonicalIds, language: targetLang }),
        });
        const data = (await res.json()) as {
          questions?: QuizQuestion[];
          error?: string;
        };
        if (!res.ok || !data.questions?.length) {
          setError(data.error ?? "Could not switch language for these questions.");
          return;
        }
        setQuestions(data.questions);
        setActiveLanguage(targetLang);
        setTopicLanguage(targetLang);
        writeStoredPracticeLanguage(targetLang);
      } catch {
        setError("Network error while switching language.");
      } finally {
        setIsSwitchingLanguage(false);
      }
    },
    [activeLanguage, isSwitchingLanguage, questions]
  );

  const startSubjectQuiz = useCallback(() => {
    resultSubmittedRef.current = false;
    setTestName(subject);
    setQuizId(generateQuizId());
    setActiveLevel(subjectLevel);
    setActiveChapter(undefined);
    void runQuizRequest(
      "/api/ai-chat/quiz",
      {
        subject,
        language: quizLanguage,
        level: subjectLevel,
        format: subjectFormat || undefined,
        sourceModule: "NEET_QUIZ",
      },
      "subjectForm"
    );
  }, [quizLanguage, runQuizRequest, subject, subjectLevel, subjectFormat]);
  const startTopicQuiz = useCallback(() => {
    if (!topicText.trim()) {
      setError("Please select a chapter.");
      return;
    }
    resultSubmittedRef.current = false;
    const finalTopic = customTopicText.trim()
      ? `${topicText.trim()} - ${customTopicText.trim()}`
      : topicText.trim();
    setTestName(`${topicSubject} - ${finalTopic}`);
    setQuizId(generateQuizId());
    setActiveLevel(topicLevel);
    setActiveChapter(topicText.trim());
    void runQuizRequest(
      "/api/ai-chat/quiz",
      {
        subject: topicSubject,
        language: topicLanguage,
        topic: finalTopic,
        questionCount: topicQuestionCount,
        level: topicLevel,
        format: topicFormat || undefined,
        sourceModule: "TOPIC_WISE_QUIZ",
      },
      "topicForm"
    );
  }, [
    runQuizRequest,
    topicLanguage,
    topicQuestionCount,
    topicSubject,
    topicText,
    topicLevel,
    customTopicText,
    topicFormat,
  ]);
  const startPyqQuiz = useCallback(() => {
    resultSubmittedRef.current = false;
    const yearLabel = pyqYear === "all" ? "All Years" : pyqYear;
    setTestName(`NEET PYQ - ${pyqSubject} (${yearLabel})`);
    setQuizId(generateQuizId());
    setActiveLevel("Hard");
    setActiveChapter(undefined);
    void runQuizRequest(
      "/api/ai-chat/quiz/pyq",
      {
        subject: pyqSubject,
        years: pyqYear === "all" ? undefined : [Number(pyqYear)],
        questionCount: pyqQuestionCount,
        sourceModule: "PYQ_PRACTICE",
      },
      "pyqForm"
    );
  }, [runQuizRequest, pyqSubject, pyqYear, pyqQuestionCount]);

  const startNcertQuiz = useCallback(() => {
    if (!ncertChapter.trim()) {
      setError("Please select an NCERT chapter to practice.");
      return;
    }
    resultSubmittedRef.current = false;
    const testTitle = `NCERT Practice - ${ncertSubject}: ${ncertChapter}`;
    setTestName(testTitle);
    setQuizId(generateQuizId());
    setActiveLevel(ncertLevel);
    setActiveChapter(ncertChapter.trim());
    void runQuizRequest(
      "/api/ai-chat/quiz",
      {
        subject: ncertSubject,
        language: ncertLanguage,
        topic: ncertChapter.trim(),
        questionCount: ncertQuestionCount,
        level: ncertLevel,
        format: ncertFormat || undefined,
        sourceModule: "NCERT_QUIZ",
      },
      "ncertForm"
    );
  }, [
    runQuizRequest,
    ncertSubject,
    ncertChapter,
    ncertLanguage,
    ncertQuestionCount,
    ncertLevel,
    ncertFormat,
  ]);

  const saveAttempt = useCallback(
    async (finalAnswers: QuizAnswer[]) => {
      const correct = finalAnswers.filter((a) => a.correct).length;
      const wrong = finalAnswers.filter((a) => a.selectedIndex !== null && !a.correct).length;
      const unattempted = finalAnswers.filter((a) => a.selectedIndex === null).length;
      const score = correct * 4 - wrong * 1;
      const attempted = correct + wrong;
      const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
      const timeTakenSec = finalAnswers.reduce((sum, a) => sum + a.timeTakenSeconds, 0);
      const subjectSet = new Set(questions.map((q) => q.subject));
      const attemptSubjectLabel = subjectSet.size === 1 ? Array.from(subjectSet)[0] : "Full NEET";
      const topicMap = new Map<string, { topic: string; subject: string; correct: number; wrong: number; unattempted: number }>();
      finalAnswers.forEach((answer, index) => {
        const question = questions[index];
        if (!question) return;
        const topicKey = question.topic?.trim() || question.subject;
        const entry =
          topicMap.get(topicKey) ??
          { topic: topicKey, subject: question.subject, correct: 0, wrong: 0, unattempted: 0 };
        if (answer.selectedIndex === null) entry.unattempted += 1;
        else if (answer.correct) entry.correct += 1;
        else entry.wrong += 1;
        topicMap.set(topicKey, entry);
      });
      try {
        await fetch("/api/ai-chat/quiz/attempt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "finalize",
            attemptId: attemptIdRef.current || undefined,
            quizId: dbQuizIdRef.current || undefined,
            subject: attemptSubjectLabel,
            topic: topicText.trim() || undefined,
            totalQuestions: finalAnswers.length,
            correct,
            wrong,
            unattempted,
            score,
            accuracy,
            timeTakenSec,
            breakdown: { topics: Array.from(topicMap.values()) },
          }),
        });
      } catch {
        // Dashboard stats can catch up next time; don't block the summary screen.
      }
    },
    [questions, topicText]
  );

  const selectOption = useCallback(
    (optionIndex: number) => {
      if (!currentQuestion) return;
      // Answer Locking: once answered, the question is locked (no manipulation)
      if (answersByIndex[currentIndex]?.selectedIndex !== undefined && answersByIndex[currentIndex]?.selectedIndex !== null) {
        return;
      }

      const isCorrect = optionIndex === currentQuestion.correctIndex;
      const timeSpent = Math.max(
        1,
        questionStartTimeRef.current ? Math.round((Date.now() - questionStartTimeRef.current) / 1000) : 0
      );

      // Instant local feedback state
      setAnswersByIndex((prev) => ({
        ...prev,
        [currentIndex]: {
          questionId: currentQuestion.id,
          selectedIndex: optionIndex,
          correct: isCorrect,
          timeTakenSeconds: timeSpent,
        },
      }));

      // Asynchronously persist per-question answer to server
      if (attemptIdRef.current || dbQuizIdRef.current) {
        fetch("/api/ai-chat/quiz/answer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attemptId: attemptIdRef.current,
            quizId: dbQuizIdRef.current,
            questionId: currentQuestion.id,
            selectedIndex: optionIndex,
            correctIndex: currentQuestion.correctIndex,
            timeTakenSec: timeSpent,
            questionText: currentQuestion.text,
            options: currentQuestion.options,
            subject: currentQuestion.subject,
            chapter: currentQuestion.chapter,
            topic: currentQuestion.topic,
            solution: currentQuestion.explanation,
          }),
        }).catch((err) => {
          console.warn("[Answer persistence warning]", err);
        });
      }
    },
    [currentQuestion, currentIndex, answersByIndex]
  );

  const goPrev = useCallback(() => {
    setCurrentIndex((i) => Math.max(0, i - 1));
  }, []);

  const goNext = useCallback(() => {
    setCurrentIndex((i) => Math.min(questions.length - 1, i + 1));
  }, [questions.length]);

  const submitQuiz = useCallback(() => {
    setStage("summary");
  }, []);

  useEffect(() => {
    if (stage !== "active") return;

    if (totalRemaining <= 0) {
      setStage("summary");
      return;
    }

    const timer = window.setTimeout(() => setTotalRemaining((current) => current - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [totalRemaining, stage]);

  const score = useMemo(() => {
    const correct = orderedAnswers.filter((a) => a.correct).length;
    const wrong = orderedAnswers.filter((a) => a.selectedIndex !== null && !a.correct).length;
    const unattempted = orderedAnswers.filter((a) => a.selectedIndex === null).length;
    const marks = correct * 4 - wrong * 1;
    const attempted = correct + wrong;
    const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;

    return { correct, wrong, unattempted, marks, accuracy, total: orderedAnswers.length };
  }, [orderedAnswers]);

  const performanceLabel = useMemo(() => {
    if (score.accuracy >= 85) return "Excellent";
    if (score.accuracy >= 65) return "Good";
    if (score.accuracy >= 40) return "Average";
    return "Needs Improvement";
  }, [score.accuracy]);

  const subjectResults = useMemo(() => {
    const map = new Map<string, SubjectTally>();
    orderedAnswers.forEach((answer, index) => {
      const question = questions[index];
      if (!question) return;
      const entry = map.get(question.subject) ?? {
        subject: question.subject,
        correct: 0,
        wrong: 0,
        unattempted: 0,
      };
      if (answer.selectedIndex === null) entry.unattempted += 1;
      else if (answer.correct) entry.correct += 1;
      else entry.wrong += 1;
      map.set(question.subject, entry);
    });
    return Array.from(map.values()).map((entry) => ({
      ...entry,
      score: entry.correct * 4 - entry.wrong * 1,
      maxScore: (entry.correct + entry.wrong + entry.unattempted) * 4,
    }));
  }, [orderedAnswers, questions]);

  const subjectLabel = useMemo(() => {
    const subjects = Array.from(new Set(questions.map((q) => q.subject)));
    if (subjects.length === 0) return "General";
    if (subjects.length === 1) return subjects[0];
    return `Full NEET (${subjects.join(", ")})`;
  }, [questions]);
  const chapterLabel = useMemo(() => activeChapter || "Full Syllabus", [activeChapter]);
  const topicLabel = useMemo(() => {
    const topics = Array.from(
      new Set(questions.map((q) => q.topic).filter((t): t is string => Boolean(t?.trim())))
    );
    if (topics.length === 0) return "Various Topics";
    if (topics.length === 1) return topics[0];
    return "Multiple Topics";
  }, [questions]);
  const durationLabel = useMemo(() => {
    const totalSeconds = entries.reduce((sum, e) => sum + e.questionCount * e.timerSeconds, 0);
    const minutes = Math.round(totalSeconds / 60);
    return `${minutes} minutes`;
  }, [entries]);
  const totalMarks = questions.length * 4;

  const pdfShowHindi = isHindiMode(activeLanguage);
  const questionPages = useMemo(
    () => partitionQuestionsIntoPages(questions, pdfShowHindi),
    [questions, pdfShowHindi]
  );
  const solutionPages = useMemo(
    () => partitionSolutionsIntoPages(questions, pdfShowHindi),
    [questions, pdfShowHindi]
  );
  const totalNumberedPages = questionPages.length + solutionPages.length;

  const downloadReviewPdf = useCallback(async () => {
    if (!pdfContainerRef.current) return;
    setIsGeneratingPdf(true);
    setError(null);
    try {
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
        compress: true,
      });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();

      await waitForImages(pdfContainerRef.current);
      await nextFrame();

      const pageElements = Array.from(
        pdfContainerRef.current.querySelectorAll<HTMLElement>("[data-pdf-page]")
      );

      if (pageElements.length === 0) {
        throw new Error("No pages available for PDF generation");
      }

      let pageIndex = 0;
      for (const pageEl of pageElements) {
        const canvas = await html2canvas(pageEl, {
          scale: 2,
          useCORS: true,
          backgroundColor: "#ffffff",
          logging: false,
        });

        const imgData = canvas.toDataURL("image/jpeg", 0.92);
        canvas.width = 0;
        canvas.height = 0;
        if (pageIndex > 0) {
          pdf.addPage();
        }
        pdf.addImage(imgData, "JPEG", 0, 0, pageWidth, pageHeight, undefined, "FAST");
        pageIndex++;
      }

      const sanitizeFilePart = (val: string) =>
        val.replace(/[<>:"/\\|?*]+/g, "-").replace(/\s+/g, " ").trim();
      const idPart = sanitizeFilePart(quizId || generateQuizId());
      const chapterPart = sanitizeFilePart(chapterLabel || "Full Syllabus");
      const topicPart = sanitizeFilePart(topicLabel || "General");
      const pdfFileName = `Quiz-${idPart}_${chapterPart}(${topicPart})-Atomic_Pathshala.pdf`;

      pdf.save(pdfFileName);

      if (dbQuizIdRef.current) {
        fetch("/api/ai-chat/quiz/pdf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            quizId: dbQuizIdRef.current,
            fileName: pdfFileName,
          }),
        }).catch((pdfErr) => {
          console.warn("[PDF Record persistence warning]", pdfErr);
        });
      }
    } catch (err) {
      console.error("PDF generation failed:", err);
      setError("Could not generate PDF. Please try again.");
    } finally {
      setIsGeneratingPdf(false);
    }
  }, [quizId, chapterLabel, topicLabel]);

  useEffect(() => {
    if (stage !== "summary" || resultSubmittedRef.current || subjectResults.length === 0) return;
    resultSubmittedRef.current = true;
    void saveAttempt(orderedAnswers);
    void fetch("/api/ai-chat/quiz-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ testName: testName || "Quiz", results: subjectResults }),
    }).catch(() => {
      // Result saving is best-effort; it must not block showing the summary screen.
    });
  }, [stage, subjectResults, testName, saveAttempt, orderedAnswers]);

  const selectedIndexForCurrent = answersByIndex[currentIndex]?.selectedIndex ?? null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-atomic-navy">
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #quiz-review-printable,
          #quiz-review-printable * {
            visibility: visible;
          }
          #quiz-review-printable {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            padding: 16px;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>
      <header className="no-print flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        <p className="text-sm font-semibold text-atomic-orange">NEET Quiz</p>
      </header>

      {/* Hidden discrete multi-page container — captured for PDF export */}
      <div
        ref={pdfContainerRef}
        style={{
          position: "fixed",
          top: 0,
          left: "-10000px",
          zIndex: -100,
          opacity: 1,
          pointerEvents: "none",
        }}
      >
        {/* Cover Page */}
        <div
          data-pdf-page="true"
          style={{
            width: "794px",
            height: "1123px",
            backgroundColor: "#ffffff",
            fontFamily: "Georgia, 'Times New Roman', serif",
            color: "#1a1a1a",
            padding: "48px 56px",
            boxSizing: "border-box",
            position: "relative",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <PdfWatermark />
          <div style={{ zIndex: 1 }}>
            <div style={{ textAlign: "center", marginTop: "16px" }}>
              <h1
                style={{
                  fontSize: "38px",
                  fontWeight: 700,
                  letterSpacing: "2px",
                  margin: 0,
                  color: "#0f172a",
                }}
              >
                ATOMIC PATHSHALA
              </h1>
              <img
                src="/atomic-logo.png"
                alt="Atomic Pathshala"
                crossOrigin="anonymous"
                style={{ width: "100px", height: "auto", margin: "20px auto 0", display: "block" }}
              />
            </div>

            <div style={{ marginTop: "44px", border: "1.5px solid #cbd5e1", borderRadius: "6px" }}>
              {[
                ["Quiz ID", quizId || "—"],
                ["Quiz Name", testName || "NEET Practice Quiz"],
                ["Subject", subjectLabel],
                ["Chapter", chapterLabel],
                ["Topic", topicLabel],
                ["Total Questions", String(questions.length)],
                ["Total Marks", String(totalMarks)],
              ].map(([label, value], idx) => (
                <div
                  key={label}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "12px 24px",
                    borderBottom: idx === 6 ? "none" : "1px solid #e2e8f0",
                    fontSize: "14.5px",
                  }}
                >
                  <span style={{ fontWeight: 600, color: "#334155" }}>{label}</span>
                  <span style={{ color: "#0f172a" }}>{value}</span>
                </div>
              ))}
            </div>
          </div>

          <div style={{ zIndex: 1, marginBottom: "16px" }}>
            <div style={{ display: "flex", justifyContent: "center", gap: "56px" }}>
              <div style={{ textAlign: "center" }}>
                <img
                  src="/telegram-qr.png"
                  alt="Telegram QR"
                  crossOrigin="anonymous"
                  style={{ width: "100px", height: "100px", margin: "0 auto", display: "block" }}
                />
                <p style={{ marginTop: "6px", fontSize: "11.5px", color: "#475569" }}>
                  Join us on Telegram
                </p>
              </div>
              <div style={{ textAlign: "center" }}>
                <img
                  src="/AP-YT-QR-CODE.png"
                  alt="YouTube QR"
                  crossOrigin="anonymous"
                  style={{ width: "100px", height: "100px", margin: "0 auto", display: "block" }}
                />
                <p style={{ marginTop: "6px", fontSize: "11.5px", color: "#475569" }}>
                  Subscribe on YouTube
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Question Pages */}
        {questionPages.map((page) => (
          <div
            key={`q-page-${page.pageIndex}-${page.subject}`}
            data-pdf-page="true"
            style={{
              width: "794px",
              height: "1123px",
              backgroundColor: "#ffffff",
              fontFamily: '"Times New Roman", Times, serif',
              color: "#111111",
              padding: "32px 40px 24px 40px",
              boxSizing: "border-box",
              position: "relative",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            <PdfWatermark />
            <div style={{ zIndex: 1, display: "flex", flexDirection: "column", flex: 1 }}>
              <PdfPageHeader
                title={testName || "NEET Practice Paper"}
                subtitle={`${subjectLabel} • ${chapterLabel}`}
                quizId={quizId || "—"}
              />

              <div
                style={{
                  textAlign: "center",
                  fontSize: "15px",
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "1px",
                  borderBottom: "1.5px solid #000000",
                  paddingBottom: "4px",
                  marginBottom: "12px",
                }}
              >
                {page.subject}
              </div>

              {pdfShowHindi ? (
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      columnGap: "20px",
                      borderBottom: "1px solid #94a3b8",
                      paddingBottom: "4px",
                      marginBottom: "10px",
                      fontSize: "11px",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                      color: "#334155",
                    }}
                  >
                    <span>English</span>
                    <span>हिंदी (Hindi)</span>
                  </div>
                  {page.left.map((q) => (
                    <PdfQuestionBlock key={q.id} q={q} globalIndex={q.globalIndex} showHindi={true} />
                  ))}
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    columnGap: "24px",
                    flex: 1,
                  }}
                >
                  <div style={{ borderRight: "1px solid #e2e8f0", paddingRight: "12px" }}>
                    {page.left.map((q) => (
                      <PdfQuestionBlock key={q.id} q={q} globalIndex={q.globalIndex} showHindi={false} />
                    ))}
                  </div>
                  <div style={{ paddingLeft: "12px" }}>
                    {page.right.map((q) => (
                      <PdfQuestionBlock key={q.id} q={q} globalIndex={q.globalIndex} showHindi={false} />
                    ))}
                  </div>
                </div>
              )}
            </div>

            <PdfPageFooter
              quizId={quizId || "—"}
              currentPage={page.pageIndex}
              totalPages={totalNumberedPages}
            />
          </div>
        ))}

        {/* Solution Pages */}
        {solutionPages.map((sPage) => (
          <div
            key={`sol-page-${sPage.pageIndex}`}
            data-pdf-page="true"
            style={{
              width: "794px",
              height: "1123px",
              backgroundColor: "#ffffff",
              fontFamily: '"Times New Roman", Times, serif',
              color: "#111111",
              padding: "32px 40px 24px 40px",
              boxSizing: "border-box",
              position: "relative",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            <PdfWatermark />
            <div style={{ zIndex: 1, display: "flex", flexDirection: "column", flex: 1 }}>
              <PdfPageHeader
                title="Answer Key & Solutions"
                subtitle={`${subjectLabel} • ${chapterLabel}`}
                quizId={quizId || "—"}
              />

              {sPage.hasAnswerKey && (
                <div
                  style={{
                    marginBottom: "14px",
                    padding: "10px 14px",
                    backgroundColor: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "6px",
                  }}
                >
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: "12.5px",
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                      marginBottom: "6px",
                      color: "#0f172a",
                    }}
                  >
                    Answer Key
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(8, 1fr)",
                      gap: "4px 8px",
                      fontSize: "12px",
                      color: "#1e293b",
                    }}
                  >
                    {questions.map((q, i) => (
                      <div key={q.id}>
                        <strong>Q{i + 1}:</strong> ({String.fromCharCode(65 + Math.max(0, Math.min(3, q.correctIndex ?? 0)))})
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div
                style={{
                  fontSize: "14px",
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.5px",
                  borderBottom: "1.5px solid #000000",
                  paddingBottom: "3px",
                  marginBottom: "12px",
                }}
              >
                Detailed Solutions
              </div>

              {pdfShowHindi ? (
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      columnGap: "20px",
                      borderBottom: "1px solid #94a3b8",
                      paddingBottom: "4px",
                      marginBottom: "10px",
                      fontSize: "11px",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                      color: "#334155",
                    }}
                  >
                    <span>English Solution</span>
                    <span>हिंदी समाधान (Hindi Solution)</span>
                  </div>
                  {sPage.left.map((q) => (
                    <PdfSolutionBlock key={q.id} q={q} globalIndex={q.globalIndex} showHindi={true} />
                  ))}
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    columnGap: "24px",
                    flex: 1,
                  }}
                >
                  <div style={{ borderRight: "1px solid #e2e8f0", paddingRight: "12px" }}>
                    {sPage.left.map((q) => (
                      <PdfSolutionBlock key={q.id} q={q} globalIndex={q.globalIndex} showHindi={false} />
                    ))}
                  </div>
                  <div style={{ paddingLeft: "12px" }}>
                    {sPage.right.map((q) => (
                      <PdfSolutionBlock key={q.id} q={q} globalIndex={q.globalIndex} showHindi={false} />
                    ))}
                  </div>
                </div>
              )}
            </div>

            <PdfPageFooter
              quizId={quizId || "—"}
              currentPage={questionPages.length + sPage.pageIndex}
              totalPages={totalNumberedPages}
            />
          </div>
        ))}
      </div>

            <div className="flex-1 overflow-y-auto px-4 py-6">
        {stage === "modeSelect" && (
          <div className="mx-auto w-full max-w-md">
            <h1 className="mb-1 text-xl font-bold text-slate-900 dark:text-white">NEET Quiz</h1>
            <p className="mb-6 text-sm text-slate-500 dark:text-slate-400">
              Choose how you want to practice.
            </p>

            {error && (
              <p className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </p>
            )}

            <div className="space-y-3">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStage("subjectForm");
                }}
                className="flex w-full items-center gap-4 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-500 p-4 text-left shadow-md transition hover:brightness-105 active:scale-[0.99]"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">
                    NEET Quiz (Full Syllabus)
                  </p>
                  <p className="text-xs text-white/80">
                    Subject-wise or full NEET timed test
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStage("topicForm");
                }}
                className="flex w-full items-center gap-4 rounded-2xl bg-blue-600 p-4 text-left shadow-md transition hover:brightness-105 active:scale-[0.99]"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white">
                  <BookMarked className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">
                    Topic-wise Quiz
                  </p>
                  <p className="text-xs text-white/80">
                    Practice a specific chapter or topic only
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStage("pyqForm");
                }}
                className="flex w-full items-center gap-4 rounded-2xl bg-blue-600 p-4 text-left shadow-md transition hover:brightness-105 active:scale-[0.99]"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">
                    PYQ Practice
                  </p>
                  <p className="text-xs text-white/80">
                    Real NEET previous year questions, by year and subject
                  </p>
                </div>
              </button>

              {/* 4. NCERT Chapterwise Question Practice Card */}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNcertChapter(NCERT_CHAPTERS[ncertSubject]?.[0] || "");
                  setStage("ncertForm");
                }}
                className="flex w-full items-center gap-4 rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 p-4 text-left shadow-md transition hover:brightness-105 active:scale-[0.99]"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">
                    NCERT Chapterwise Question Practice
                  </p>
                  <p className="text-xs text-white/80">
                    Line-by-line NCERT questions &amp; concept drill for Class 11 &amp; 12
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {stage === "subjectForm" && (
          <div className="mx-auto w-full max-w-md">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStage("modeSelect");
              }}
              className="mb-4 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:border-atomic-orange hover:bg-orange-50 hover:text-atomic-orange active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-orange-950/20"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <h1 className="mb-1 text-xl font-bold text-slate-900 dark:text-white">
              NEET Quiz (Full Syllabus)
            </h1>
            <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">
              Choose a subject to begin your timed practice test.
            </p>
            <div className="mb-4 space-y-2">
              {SUBJECT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setSubject(option.value)}
                  className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-medium transition ${
                    subject === option.value
                      ? "border-atomic-orange bg-orange-50 text-atomic-orange dark:bg-orange-950/20"
                      : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="mb-5">
              <span className="mb-1 block text-xs font-medium text-slate-500">Language</span>
              <CustomSelect
                value={quizLanguage}
                onChange={(val) => {
                  const next = (normalizePracticeLanguage(val) ?? "en") as QuizLanguage;
                  setQuizLanguage(next);
                  writeStoredPracticeLanguage(next);
                }}
                options={LANGUAGE_OPTIONS}
                label="Language"
              />
            </div>
            <div className="mb-5">
              <span className="mb-1 block text-xs font-medium text-slate-500">Difficulty Level</span>
              <CustomSelect
                value={subjectLevel}
                onChange={(val) => setSubjectLevel(val as QuizLevel)}
                options={LEVEL_OPTIONS}
                label="Difficulty Level"
              />
            </div>
            <div className="mb-5">
              <span className="mb-1 block text-xs font-medium text-slate-500">Question Format</span>
              <CustomSelect
                value={subjectFormat}
                onChange={(val) => setSubjectFormat(val as QuestionType | "")}
                options={FORMAT_OPTIONS}
                label="Question Format"
              />
            </div>
            <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <p className="mb-1 font-semibold">Rules</p>
              <ul className="list-disc space-y-1 pl-4">
                <li>Correct answer = +4, Wrong answer = -1, Unattempted = 0</li>
                <li>Results are shown only after you submit the test</li>
                <li>Use Previous/Next to move freely between questions</li>
                <li>Timer auto-submits when time runs out</li>
                <li>Biology: 60s/question, Physics &amp; Chemistry: 90s/question</li>
              </ul>
            </div>
            {error && (
              <p className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={startSubjectQuiz}
              className="w-full rounded-xl bg-atomic-orange px-4 py-3 text-sm font-semibold text-white shadow-md hover:bg-atomic-orange-dark"
            >
              Start Quiz
            </button>
          </div>
        )}

        {stage === "topicForm" && (
          <div className="mx-auto w-full max-w-md">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStage("modeSelect");
              }}
              className="mb-4 flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-atomic-orange"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <h1 className="mb-1 text-xl font-bold text-slate-900 dark:text-white">Topic-wise Quiz</h1>
            <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
              Practice a specific chapter or topic only.
            </p>
            <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700 space-y-4">
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Language</span>
                <CustomSelect
                  value={topicLanguage}
                  onChange={(val) => {
                  const next = (normalizePracticeLanguage(val) ?? "en") as QuizLanguage;
                  setTopicLanguage(next);
                  writeStoredPracticeLanguage(next);
                }}
                  options={LANGUAGE_OPTIONS}
                  label="Language"
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Subject</span>
                <CustomSelect
                  value={topicSubject}
                  onChange={(val) => {
                    setTopicSubject(val as Exclude<QuizSubject, "Full NEET">);
                    setTopicText("");
                    setCustomTopicText("");
                  }}
                  options={TOPIC_SUBJECT_OPTIONS}
                  label="Subject"
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Chapter</span>
                <CustomSelect
                  value={topicText}
                  onChange={(val) => setTopicText(val as string)}
                  options={[
                    { value: "", label: "Select a chapter" },
                    ...NCERT_CHAPTERS[topicSubject].map((chapter) => ({
                      value: chapter,
                      label: chapter,
                    })),
                  ]}
                  placeholder="Select a chapter"
                  label="Chapter"
                  searchable={true}
                />
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">
                  Specific topic (optional)
                </span>
                <input
                  value={customTopicText}
                  onChange={(event) => setCustomTopicText(event.target.value)}
                  placeholder="e.g. Spermatogenesis — leave blank for full chapter"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-atomic-orange dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">
                  Number of questions
                </span>
                <CustomSelect
                  value={topicQuestionCount}
                  onChange={(val) => setTopicQuestionCount(Number(val))}
                  options={[
                    { value: 5, label: "5 Questions" },
                    { value: 10, label: "10 Questions" },
                    { value: 15, label: "15 Questions" },
                    { value: 20, label: "20 Questions" },
                  ]}
                  label="Number of questions"
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Difficulty Level</span>
                <CustomSelect
                  value={topicLevel}
                  onChange={(val) => setTopicLevel(val as QuizLevel)}
                  options={LEVEL_OPTIONS}
                  label="Difficulty Level"
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Question Format</span>
                <CustomSelect
                  value={topicFormat}
                  onChange={(val) => setTopicFormat(val as QuestionType | "")}
                  options={FORMAT_OPTIONS}
                  label="Question Format"
                />
              </div>
              {error && (
                <p className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={startTopicQuiz}
                className="w-full rounded-xl bg-atomic-blue px-4 py-3 text-sm font-semibold text-white shadow-md hover:bg-blue-800"
              >
                Start Topic Quiz
              </button>
            </div>
          </div>
        )}

        {stage === "pyqForm" && (
          <div className="mx-auto w-full max-w-md">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStage("modeSelect");
              }}
              className="mb-4 flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-atomic-orange"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <h1 className="mb-1 text-xl font-bold text-slate-900 dark:text-white">PYQ Practice</h1>
            <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
              Practice with real NEET previous year questions.
            </p>
            <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700 space-y-4">
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Subject</span>
                <CustomSelect
                  value={pyqSubject}
                  onChange={(val) => setPyqSubject(val as PyqSubjectOption)}
                  options={PYQ_SUBJECT_OPTIONS}
                  label="Subject"
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">Year</span>
                <CustomSelect
                  value={pyqYear}
                  onChange={(val) => setPyqYear(val as string)}
                  options={[
                    { value: "all", label: "All Years" },
                    ...PYQ_AVAILABLE_YEARS.map((year) => ({ value: year, label: year })),
                  ]}
                  label="Year"
                  searchable={true}
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-500">
                  Number of questions
                </span>
                <CustomSelect
                  value={pyqQuestionCount}
                  onChange={(val) => setPyqQuestionCount(Number(val))}
                  options={[
                    { value: 5, label: "5 Questions" },
                    { value: 10, label: "10 Questions" },
                    { value: 15, label: "15 Questions" },
                    { value: 20, label: "20 Questions" },
                  ]}
                  label="Number of questions"
                />
              </div>
              {error && (
                <p className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={startPyqQuiz}
                className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-md hover:bg-blue-700"
              >
                Start PYQ Practice
              </button>
            </div>
          </div>
        )}

        {stage === "ncertForm" && (
          <div className="mx-auto w-full max-w-lg">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStage("modeSelect");
              }}
              className="mb-4 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <div className="mb-4">
              <div className="flex items-center gap-2 mb-1">
                <span className="bg-emerald-100 text-emerald-800 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full">
                  NCERT Canonical Base
                </span>
              </div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                NCERT Chapterwise Question Practice
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Practice line-by-line questions directly mapped to NCERT Class 11 &amp; 12 syllabus.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900 space-y-4">
              {/* Subject Selector Tabs */}
              <div>
                <span className="mb-1.5 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  Select Subject
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(["Biology", "Chemistry", "Physics"] as const).map((sub) => {
                    const isSelected = ncertSubject === sub;
                    return (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => {
                          setNcertSubject(sub);
                          setNcertChapter(NCERT_CHAPTERS[sub]?.[0] || "");
                        }}
                        className={`py-2 px-3 rounded-xl font-bold text-xs transition text-center ${
                          isSelected
                            ? "bg-emerald-600 text-white shadow-sm"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {sub}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* NCERT Chapter Selection with Search */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    Select NCERT Chapter
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {NCERT_CHAPTERS[ncertSubject]?.length || 0} Chapters
                  </span>
                </div>

                <div className="relative mb-2">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search chapter name..."
                    value={ncertSearchQuery}
                    onChange={(e) => setNcertSearchQuery(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto space-y-1 p-1 rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 no-scrollbar">
                  {NCERT_CHAPTERS[ncertSubject]
                    ?.filter((ch) =>
                      ch.toLowerCase().includes(ncertSearchQuery.toLowerCase())
                    )
                    .map((ch, idx) => {
                      const isSelected = ncertChapter === ch;
                      return (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setNcertChapter(ch)}
                          className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition flex items-center justify-between ${
                            isSelected
                              ? "bg-emerald-600 text-white font-bold shadow-sm"
                              : "hover:bg-slate-200/60 text-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          }`}
                        >
                          <span className="truncate">
                            {idx + 1}. {ch}
                          </span>
                          {isSelected && <span className="text-[10px]">✓ Selected</span>}
                        </button>
                      );
                    })}
                </div>
              </div>

              {/* Grid: Language, Count, Level, Format */}
              <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <span className="mb-1 block font-medium text-slate-500">Language</span>
                  <CustomSelect
                    value={ncertLanguage}
                    onChange={(val) => {
                  const next = (normalizePracticeLanguage(val) ?? "en") as QuizLanguage;
                  setNcertLanguage(next);
                  writeStoredPracticeLanguage(next);
                }}
                    options={LANGUAGE_OPTIONS}
                    label="Language"
                  />
                </div>

                <div>
                  <span className="mb-1 block font-medium text-slate-500">Questions Count</span>
                  <CustomSelect
                    value={ncertQuestionCount}
                    onChange={(val) => setNcertQuestionCount(Number(val))}
                    options={[
                      { value: 10, label: "10 Questions" },
                      { value: 15, label: "15 Questions" },
                      { value: 20, label: "20 Questions" },
                      { value: 30, label: "30 Questions" },
                      { value: 45, label: "45 Questions (Full Test)" },
                    ]}
                    label="Questions Count"
                  />
                </div>

                <div>
                  <span className="mb-1 block font-medium text-slate-500">Difficulty</span>
                  <CustomSelect
                    value={ncertLevel}
                    onChange={(val) => setNcertLevel(val as QuizLevel)}
                    options={LEVEL_OPTIONS}
                    label="Difficulty"
                  />
                </div>

                <div>
                  <span className="mb-1 block font-medium text-slate-500">Question Format</span>
                  <CustomSelect
                    value={ncertFormat}
                    onChange={(val) => setNcertFormat(val as QuestionType | "")}
                    options={FORMAT_OPTIONS}
                    label="Question Format"
                  />
                </div>
              </div>

              {error && (
                <p className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={startNcertQuiz}
                disabled={!ncertChapter}
                className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 transition flex items-center justify-center gap-2"
              >
                <BookOpen className="h-4 w-4" />
                <span>Start NCERT Chapter Practice ({ncertQuestionCount} Q)</span>
              </button>
            </div>
          </div>
        )}

        {stage === "loading" && (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-atomic-orange border-t-transparent" />
            <p className="text-sm text-slate-500 dark:text-slate-400">Preparing your quiz...</p>
          </div>
        )}
        {stage === "active" && currentQuestion && (
          <div className="mx-auto w-full max-w-xl">
            <div className="mb-4 flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>
                {currentQuestion.subject} · Question {currentIndex + 1} / {questions.length}
              </span>
              <div className="flex items-center gap-2">
                <span
                  className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
                    totalRemaining <= 60
                      ? "bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-300"
                      : "bg-blue-50 text-atomic-blue dark:bg-blue-900/20"
                  }`}
                >
                  <Clock3 className="h-3.5 w-3.5" />
                  {formatTime(totalRemaining)}
                </span>
              </div>
            </div>

            <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-atomic-orange transition-all"
                style={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }}
              />
            </div>

            <div className="mb-2 mt-4">
              <BilingualQuestionView
                question={currentQuestion as RichBilingualQuestion}
                practiceLanguage={activeLanguage}
              />
            </div>
            <QuestionExtras question={currentQuestion} variant="screen" />

            <div className="space-y-2.5">
              {currentQuestion.options.map((option, index) => {
                const isSelected = selectedIndexForCurrent === index;
                const isAnswerLocked = selectedIndexForCurrent !== null;
                const isCorrectOption = index === currentQuestion.correctIndex;
                const isIncorrectSelection = isSelected && !isCorrectOption;

                let optionStyle =
                  "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800";
                let badge = null;

                if (isAnswerLocked && showInstantFeedback) {
                  if (isCorrectOption) {
                    optionStyle =
                      "border-emerald-500 bg-emerald-50/90 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100 dark:border-emerald-500 font-semibold ring-1 ring-emerald-400";
                    badge = (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-900/80 dark:text-emerald-200">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        {isSelected ? "Correct" : "Correct Answer"}
                      </span>
                    );
                  } else if (isIncorrectSelection) {
                    optionStyle =
                      "border-rose-500 bg-rose-50/90 text-rose-950 dark:bg-rose-950/40 dark:text-rose-100 dark:border-rose-500 font-semibold ring-1 ring-rose-400";
                    badge = (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800 dark:bg-rose-900/80 dark:text-rose-200">
                        <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                        Incorrect
                      </span>
                    );
                  } else {
                    optionStyle =
                      "border-slate-200/50 text-slate-400 opacity-40 dark:border-slate-800 dark:text-slate-500 cursor-not-allowed";
                  }
                } else if (isSelected) {
                  optionStyle =
                    "border-atomic-orange bg-orange-50 text-atomic-orange dark:bg-orange-950/20";
                }

                return (
                  <button
                    key={index}
                    type="button"
                    disabled={isAnswerLocked}
                    aria-label={`Option ${String.fromCharCode(65 + index)}: ${option}`}
                    aria-pressed={isSelected}
                    onClick={() => selectOption(index)}
                    className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition ${optionStyle}`}
                  >
                    <span className="flex-1 space-y-0.5">
                      {(() => {
                        const rq = currentQuestion as RichBilingualQuestion;
                        const optEn = rq.optionsEn?.[index] || option;
                        const optHi = rq.optionsHi?.[index];
                        const showSecondLine =
                          Boolean(optHi) &&
                          isHindiMode(activeLanguage) &&
                          optHi!.trim() !== optEn.trim();
                        return (
                          <>
                            <span className="block">
                              <strong className="mr-2">{String.fromCharCode(65 + index)}.</strong>
                              <MathText text={optEn} />
                            </span>
                            {showSecondLine && (
                              <span className="block pl-6 text-xs text-slate-500 dark:text-slate-400">
                                <MathText text={optHi!} />
                              </span>
                            )}
                          </>
                        );
                      })()}
                    </span>
                    {badge}
                  </button>
                );
              })}
            </div>

            {/* Consolidated Solution Card */}
            {selectedIndexForCurrent !== null && showInstantFeedback && (
              <ConsolidatedSolutionCard
                question={currentQuestion as RichBilingualQuestion}
                selectedIndex={selectedIndexForCurrent}
                showScoreBadge={true}
                practiceLanguage={activeLanguage}
              />
            )}

            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={goPrev}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-4 w-4" />
                Previous
              </button>
              {isLastQuestion ? (
                <button
                  type="button"
                  onClick={submitQuiz}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-atomic-orange px-4 py-2.5 text-sm font-semibold text-white hover:bg-atomic-orange-dark"
                >
                  Submit Test
                </button>
              ) : (
                <button
                  type="button"
                  onClick={goNext}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}
        {stage === "summary" && (
          <div className="mx-auto w-full max-w-md text-center">
            <h1 className="mb-1 text-xl font-bold text-slate-900 dark:text-white">Quiz Complete</h1>
            <p className="mb-6 text-sm text-slate-500 dark:text-slate-400">{performanceLabel}</p>

            <div className="mb-6 grid grid-cols-2 gap-3 text-left">
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <p className="text-xs text-slate-500">Total marks</p>
                <p className="mt-1 text-lg font-bold text-atomic-orange">{score.marks}</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <p className="text-xs text-slate-500">Accuracy</p>
                <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{score.accuracy}%</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <p className="text-xs text-slate-500">Correct</p>
                <p className="mt-1 text-lg font-bold text-emerald-600">{score.correct}</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <p className="text-xs text-slate-500">Wrong</p>
                <p className="mt-1 text-lg font-bold text-red-500">{score.wrong}</p>
              </div>
              <div className="col-span-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <p className="text-xs text-slate-500">Unattempted</p>
                <p className="mt-1 text-lg font-bold text-slate-500">{score.unattempted}</p>
              </div>
            </div>

                        <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStage("review")}
                className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Review answers
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStage("modeSelect");
                }}
                className="flex-1 rounded-xl bg-atomic-orange px-4 py-3 text-sm font-semibold text-white hover:bg-atomic-orange-dark"
              >
                New quiz
              </button>
            </div>
            <button
              type="button"
              onClick={downloadReviewPdf}
              disabled={isGeneratingPdf}
              className="mt-2 w-full rounded-xl border border-atomic-orange px-4 py-2.5 text-sm font-semibold text-atomic-orange transition hover:bg-orange-50 disabled:opacity-60 dark:hover:bg-orange-950/20"
            >
              {isGeneratingPdf ? "Preparing PDF..." : "Download PDF"}
            </button>
          </div>
        )}
        {stage === "review" && (
          <div className="mx-auto w-full max-w-xl space-y-4">
            <div className="flex items-center justify-between">
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">Review</h1>
              <button
                type="button"
                onClick={downloadReviewPdf}
                disabled={isGeneratingPdf}
                className="rounded-lg border border-atomic-orange px-3 py-1.5 text-xs font-semibold text-atomic-orange hover:bg-orange-50 disabled:opacity-60 dark:hover:bg-orange-950/20"
              >
                {isGeneratingPdf ? "Preparing PDF..." : "Download PDF"}
              </button>
            </div>
            <div ref={reviewRef} className="space-y-4 bg-white p-2 dark:bg-atomic-navy">
              {questions.map((question, index) => {
                const answer = orderedAnswers[index];
                return (
                  <div
                    key={question.id}
                    className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"
                  >
                    <p className="mb-2 text-xs font-semibold text-slate-500">
                      Q{index + 1} · {question.subject} {question.topic ? `· ${question.topic}` : ""}
                    </p>
                    <div className="mb-2">
                      <BilingualQuestionView
                        question={question as RichBilingualQuestion}
                        practiceLanguage={activeLanguage}
                      />
                    </div>
                    <QuestionExtras question={question} variant="screen" />
                    <div className="mb-3 space-y-1.5">
                      {question.options.map((option, optIndex) => {
                        const isCorrect = optIndex === question.correctIndex;
                        const wasSelected = answer?.selectedIndex === optIndex;
                        const rq = question as RichBilingualQuestion;
                        return (
                          <div
                            key={optIndex}
                            className={`rounded-lg px-3 py-1.5 text-xs ${
                              isCorrect
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-300"
                                : wasSelected
                                  ? "bg-red-50 text-red-600 dark:bg-red-950/20 dark:text-red-300"
                                  : "text-slate-500"
                            }`}
                          >
                            <p>
                              <strong>{String.fromCharCode(65 + optIndex)}.</strong>{" "}
                              <MathText text={rq.optionsEn?.[optIndex] || option} />
                            </p>
                            {rq.optionsHi?.[optIndex] &&
                              isHindiMode(activeLanguage) &&
                              rq.optionsHi[optIndex]!.trim() !== (rq.optionsEn?.[optIndex] || option).trim() && (
                              <p className="pl-4 text-[11px] opacity-80">
                                <MathText text={rq.optionsHi[optIndex]!} />
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <ConsolidatedSolutionCard
                      question={question as RichBilingualQuestion}
                      selectedIndex={answer?.selectedIndex ?? null}
                      showScoreBadge={false}
                      practiceLanguage={activeLanguage}
                    />
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStage("modeSelect");
              }}
              className="w-full rounded-xl bg-atomic-orange px-4 py-3 text-sm font-semibold text-white hover:bg-atomic-orange-dark"
            >
              New quiz
            </button>
          </div>
        )}
      </div>
    </div>
  );
}