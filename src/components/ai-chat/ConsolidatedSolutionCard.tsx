"use client";

import React from "react";
import { Sparkles, BookOpen } from "lucide-react";
import { MathText } from "@/components/ai-chat/MathText";
import { formatStructuredSolution } from "@/lib/ai-chat/quiz";
import { isHindiMode } from "@/lib/ai-chat/language";
import { ReportQuestionButton } from "@/components/student/ReportQuestionButton";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";

interface ConsolidatedSolutionCardProps {
  question: RichBilingualQuestion;
  selectedIndex: number | null;
  showScoreBadge?: boolean;
  practiceLanguage?: string;
}

/**
 * Unified Solution & Explanation parent component with separate language boxes:
 * - English Solution Box (English-only)
 * - Hindi Solution Box (Hindi-only, shown when practiceLanguage === "hi")
 * Desktop: side-by-side when bilingual; Mobile: vertically stacked.
 */
export function ConsolidatedSolutionCard({
  question,
  selectedIndex,
  showScoreBadge = true,
  practiceLanguage = "hi",
}: ConsolidatedSolutionCardProps) {
  const structured = formatStructuredSolution(question);
  const isCorrect = selectedIndex !== null && selectedIndex === question.correctIndex;
  const correctLetter = String.fromCharCode(65 + Math.max(0, Math.min(3, question.correctIndex ?? 0)));

  const conceptEn = question.conceptEn || structured.concept;
  const conceptHi = question.conceptHi || "";
  const solutionEn = question.solutionEn || structured.solution;
  const solutionHi = question.solutionHi || "";
  const distractors = question.distractorAnalysis ?? [];
  const showHindiBox = isHindiMode(practiceLanguage) && Boolean(solutionHi || conceptHi || question.optionsHi?.length);
  const englishCorrectOption = question.optionsEn?.[question.correctIndex] ?? question.options?.[question.correctIndex] ?? "";
  const englishFinalAnswer = englishCorrectOption
    ? `(${correctLetter}) ${englishCorrectOption}`
    : structured.finalAnswer;
  const hindiCorrectOption = question.optionsHi?.[question.correctIndex] ?? "";
  const hindiFinalAnswer = hindiCorrectOption
    ? `(${correctLetter}) ${hindiCorrectOption}`
    : `विकल्प (${correctLetter})`;

  return (
    <div
      data-testid="consolidated-solution-card"
      className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70"
    >
      {/* Unified Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-slate-700/80">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
          <Sparkles className="h-4 w-4 text-atomic-orange" />
          <span>Solution &amp; Explanation</span>
        </div>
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

      {/* Separate Language Boxes (Desktop side-by-side in Hindi mode, Mobile stacked) */}
      <div className={`grid gap-3 ${showHindiBox ? "md:grid-cols-2" : "grid-cols-1"}`}>
        {/* ENGLISH SOLUTION BOX */}
        <section
          data-testid="english-solution-box"
          className="space-y-2.5 rounded-xl border border-blue-200/80 bg-white p-3.5 text-xs leading-relaxed text-slate-700 dark:border-blue-900/40 dark:bg-slate-800/90 dark:text-slate-200"
        >
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            English Solution
          </p>

          <div>
            <p className="font-bold text-emerald-700 dark:text-emerald-300">Correct Answer</p>
            <div className="font-semibold text-slate-900 dark:text-white">
              <MathText text={englishFinalAnswer} />
            </div>
          </div>

          <div>
            <p className="font-bold text-blue-700 dark:text-blue-400">Concept Tested</p>
            <MathText text={conceptEn} />
          </div>

          <div>
            <p className="font-bold text-amber-700 dark:text-amber-400">Detailed Explanation</p>
            <div className="whitespace-pre-line">
              <MathText text={solutionEn} />
            </div>
          </div>

          {distractors.some((d) => d.reasonEn) && (
            <div>
              <p className="font-bold text-slate-700 dark:text-slate-300">Why Other Options Are Incorrect</p>
              <ul className="mt-1 space-y-1 list-disc pl-4">
                {distractors
                  .filter((d) => d.reasonEn)
                  .map((d, i) => (
                    <li key={i}>
                      <strong>Option ({d.label}):</strong> <MathText text={d.reasonEn} />
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {(question.ncertReference || question.pyqConceptRef) && (
            <div className="flex items-center gap-1.5 pt-1 text-[11px] text-slate-500">
              <BookOpen className="h-3.5 w-3.5 text-atomic-orange shrink-0" />
              <span>{[question.ncertReference, question.pyqConceptRef].filter(Boolean).join(" · ")}</span>
            </div>
          )}
        </section>

        {/* HINDI SOLUTION BOX */}
        {showHindiBox && (
          <section
            data-testid="hindi-solution-box"
            className="space-y-2.5 rounded-xl border border-amber-200/80 bg-white p-3.5 text-xs leading-relaxed text-slate-700 dark:border-amber-900/40 dark:bg-slate-800/90 dark:text-slate-200"
          >
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              हिंदी समाधान (Hindi Solution)
            </p>

            <div>
              <p className="font-bold text-emerald-700 dark:text-emerald-300">सही उत्तर</p>
              <div className="font-semibold text-slate-900 dark:text-white">
                <MathText text={hindiFinalAnswer} />
              </div>
            </div>

            {conceptHi && (
              <div>
                <p className="font-bold text-blue-700 dark:text-blue-400">परीक्षित अवधारणा</p>
                <MathText text={conceptHi} />
              </div>
            )}

            {solutionHi && (
              <div>
                <p className="font-bold text-amber-700 dark:text-amber-400">विस्तृत व्याख्या</p>
                <div className="whitespace-pre-line">
                  <MathText text={solutionHi} />
                </div>
              </div>
            )}

            {distractors.some((d) => d.reasonHi) && (
              <div>
                <p className="font-bold text-slate-700 dark:text-slate-300">अन्य विकल्प गलत क्यों हैं</p>
                <ul className="mt-1 space-y-1 list-disc pl-4">
                  {distractors
                    .filter((d) => d.reasonHi)
                    .map((d, i) => (
                      <li key={i}>
                        <strong>विकल्प ({d.label}):</strong> <MathText text={d.reasonHi!} />
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {(question.ncertReference || question.pyqConceptRef) && (
              <div className="flex items-center gap-1.5 pt-1 text-[11px] text-slate-500">
                <BookOpen className="h-3.5 w-3.5 text-atomic-orange shrink-0" />
                <span>{[question.ncertReference, question.pyqConceptRef].filter(Boolean).join(" · ")}</span>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Report Question action */}
      <div className="mt-3 flex justify-end border-t border-slate-200/70 pt-2 dark:border-slate-700/70">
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
  );
}
