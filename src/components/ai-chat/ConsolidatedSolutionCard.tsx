"use client";

import React, { useState } from "react";
import { Sparkles, ChevronDown, ChevronUp, BookOpen } from "lucide-react";
import { MathText } from "@/components/ai-chat/MathText";
import { formatStructuredSolution } from "@/lib/ai-chat/quiz";
import { ReportQuestionButton } from "@/components/student/ReportQuestionButton";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";

interface ConsolidatedSolutionCardProps {
  question: RichBilingualQuestion;
  selectedIndex: number | null;
  showScoreBadge?: boolean;
}

/**
 * Single unified Solution container replacing duplicated solution boxes across
 * Instant Feedback and Review views. Includes Correct Answer, Concept Tested,
 * Step-by-Step Reasoning (English + Hindi), Distractor Analysis, and NCERT/PYQ ref.
 */
export function ConsolidatedSolutionCard({
  question,
  selectedIndex,
  showScoreBadge = true,
}: ConsolidatedSolutionCardProps) {
  const [showHindi, setShowHindi] = useState(true);
  const [showDistractors, setShowDistractors] = useState(false);

  const structured = formatStructuredSolution(question);
  const isCorrect = selectedIndex !== null && selectedIndex === question.correctIndex;
  const conceptEn = question.conceptEn || structured.concept;
  const conceptHi = question.conceptHi;
  const solutionEn = question.solutionEn || structured.solution;
  const solutionHi = question.solutionHi;
  const distractors = question.distractorAnalysis ?? [];

  return (
    <div
      data-testid="consolidated-solution-card"
      className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70"
    >
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-slate-700/80">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
          <Sparkles className="h-4 w-4 text-atomic-orange" />
          <span>Solution &amp; Explanation</span>
        </div>
        <div className="flex items-center gap-2">
          {solutionHi && (
            <button
              type="button"
              onClick={() => setShowHindi((v) => !v)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {showHindi ? "Hide हिंदी" : "Show हिंदी"}
            </button>
          )}
          {showScoreBadge && selectedIndex !== null && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                isCorrect
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
              }`}
            >
              {isCorrect ? "✓ +4 Marks (Correct)" : "✕ -1 Mark (Incorrect)"}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
        {/* 1. Correct Answer & 2. Concept Tested */}
        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-900/40 dark:bg-emerald-950/40">
            <p className="mb-0.5 font-bold text-emerald-800 dark:text-emerald-300">
              Correct Answer
            </p>
            <div className="font-semibold text-emerald-950 dark:text-emerald-100">
              <MathText text={structured.finalAnswer} />
            </div>
          </div>

          <div className="rounded-xl border border-blue-100 bg-white p-3 dark:border-blue-900/40 dark:bg-slate-800/90">
            <p className="mb-0.5 font-bold text-blue-600 dark:text-blue-400">
              Concept Tested
            </p>
            <div className="text-slate-700 dark:text-slate-200">
              <MathText text={conceptEn} />
            </div>
            {showHindi && conceptHi && (
              <div className="mt-1 text-slate-500 dark:text-slate-400">
                <MathText text={conceptHi} />
              </div>
            )}
          </div>
        </div>

        {/* 3. Detailed Step-by-Step Reasoning (English + Hindi) */}
        <div className="rounded-xl border border-amber-100 bg-white p-3 dark:border-amber-900/40 dark:bg-slate-800/90">
          <p className="mb-1 font-bold text-amber-700 dark:text-amber-400">
            Detailed Explanation (English)
          </p>
          <div className="whitespace-pre-line text-slate-700 dark:text-slate-200">
            <MathText text={solutionEn} />
          </div>
          {showHindi && solutionHi && (
            <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-700">
              <p className="mb-1 font-bold text-amber-700 dark:text-amber-400">
                विस्तृत व्याख्या (हिंदी)
              </p>
              <div className="whitespace-pre-line text-slate-600 dark:text-slate-300">
                <MathText text={solutionHi} />
              </div>
            </div>
          )}
        </div>

        {/* 4. Why Other Options Are Incorrect (Collapsible) */}
        {distractors.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setShowDistractors((v) => !v)}
              className="flex w-full items-center justify-between font-bold text-slate-700 dark:text-slate-200"
            >
              <span>Why other options are incorrect</span>
              {showDistractors ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {showDistractors && (
              <ul className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 dark:border-slate-700">
                {distractors.map((d, i) => (
                  <li key={i}>
                    <span className="font-semibold">Option ({d.label}): </span>
                    <MathText text={d.reasonEn} />
                    {showHindi && d.reasonHi && (
                      <span className="block text-slate-500 dark:text-slate-400">
                        <MathText text={d.reasonHi} />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* 5. NCERT / PYQ Reference + Report */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
            {(question.ncertReference || question.pyqConceptRef) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 dark:border-slate-700 dark:bg-slate-800">
                <BookOpen className="h-3 w-3 text-atomic-orange" />
                {[question.ncertReference, question.pyqConceptRef].filter(Boolean).join(" · ")}
              </span>
            )}
          </div>

          <ReportQuestionButton
            questionId={question.canonicalId || question.id}
            variant="text"
            questionMeta={{
              statement: question.text,
              options: question.options,
              correctAnswer:
                question.options[question.correctIndex] ?? String(question.correctIndex),
              solution: question.explanation,
              subject: question.subject,
              chapter: question.chapter,
              topic: question.topic,
              source: "ATOMIC_GURU_QUIZ",
            }}
          />
        </div>
      </div>
    </div>
  );
}
