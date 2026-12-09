"use client";

import React, { useState } from "react";
import { MathText } from "@/components/ai-chat/MathText";
import {
  StandardSolution,
  parseStandardSolution,
  toCompactSolution,
} from "@/lib/solutions/standard-solution";

export interface StandardSolutionViewProps {
  /** Raw solution string, Markdown, JSON, or already structured StandardSolution object */
  solution: string | StandardSolution | null | undefined;
  /** Optional Hindi translation of solution */
  solutionHi?: string | StandardSolution | null | undefined;
  /** Active language: "ENGLISH" | "HINDI" */
  activeLanguage?: "ENGLISH" | "HINDI";
  /** Correct option key: "A" | "B" | "C" | "D" */
  correctOptionKey?: string;
  /** Options dictionary to display option text in Correct Answer */
  options?: Record<string, string>;
  /** Subject for context */
  subject?: string;
  /** Optional diagram or chemical structure URL */
  imageUrl?: string | null;
  /** Custom CSS classes */
  className?: string;
  /** Whether to show bilingual toggle buttons inside the view */
  showLanguageToggle?: boolean;
}

export function StandardSolutionView({
  solution,
  solutionHi,
  activeLanguage = "ENGLISH",
  correctOptionKey,
  options,
  subject = "Science",
  imageUrl,
  className = "",
  showLanguageToggle = false,
}: StandardSolutionViewProps) {
  const [lang, setLang] = useState<"ENGLISH" | "HINDI">(activeLanguage);

  const isHindi = lang === "HINDI";

  // Resolve target solution based on selected language
  const targetRaw = isHindi ? (solutionHi || solution) : (solution || solutionHi);

  // Parse into structured StandardSolution, then normalize to compact view
  const parsedSol: StandardSolution =
    typeof targetRaw === "object" && targetRaw !== null && "stepByStep" in targetRaw
      ? (targetRaw as StandardSolution)
      : parseStandardSolution(targetRaw as string, {
          correctOptionKey,
          options,
          subject,
          lang: isHindi ? "HI" : "EN",
          imageUrl,
        });

  const compact = toCompactSolution(parsedSol, {
    correctOptionKey,
    options,
    lang: isHindi ? "HI" : "EN",
  });

  const optKey = compact.correctOptionKey;
  const resolvedImage = compact.imageUrl || imageUrl;

  return (
    <div
      className={`pyq-solution-box rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/35 dark:bg-slate-900/70 p-3.5 sm:p-4 text-slate-800 dark:text-slate-200 font-sans space-y-2 print:break-inside-avoid print:rounded-lg print:border-slate-300 print:bg-white print:p-2.5 print:text-black print:shadow-none ${className}`}
    >
      {/* Optional Bilingual Toggle (hidden when printing) */}
      {showLanguageToggle && solutionHi && (
        <div className="flex items-center justify-end pb-1.5 border-b border-emerald-200/60 dark:border-slate-800 print:hidden">
          <div className="inline-flex items-center gap-1 bg-white/80 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setLang("ENGLISH")}
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition cursor-pointer ${
                lang === "ENGLISH"
                  ? "bg-blue-600 text-white shadow-2xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLang("HINDI")}
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition cursor-pointer ${
                lang === "HINDI"
                  ? "bg-emerald-600 text-white shadow-2xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>
      )}

      {/* 1. Correct Answer */}
      <div className="text-xs sm:text-sm leading-snug text-slate-900 dark:text-emerald-100 print:text-black">
        <span className="font-bold text-emerald-800 dark:text-emerald-300 print:text-black">
          {isHindi ? "सही उत्तर:" : "Correct Answer:"}{" "}
        </span>
        <span className="font-semibold">
          {optKey ? `(${optKey}) ` : ""}
          {compact.answerText ? <MathText text={compact.answerText} /> : null}
        </span>
      </div>

      {/* Optional Diagram / Chemical Structure */}
      {resolvedImage && (
        <div className="my-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 max-w-sm print:max-w-[220px] print:border-slate-300">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolvedImage}
            alt={isHindi ? "प्रयुक्त चित्र / संरचना" : "Solution diagram"}
            className="w-full max-h-48 print:max-h-36 object-contain rounded"
            loading="lazy"
          />
        </div>
      )}

      {/* 2. Explanation */}
      {compact.explanation && (
        <div className="text-xs sm:text-sm leading-relaxed text-slate-700 dark:text-slate-200 print:text-black print:leading-snug">
          <span className="font-bold text-slate-900 dark:text-slate-100 print:text-black">
            {isHindi ? "व्याख्या:" : "Explanation:"}{" "}
          </span>
          <MathText text={compact.explanation} />
        </div>
      )}

      {/* 3. Optional NCERT Reference (never fabricated) */}
      {compact.reference && (
        <div className="pt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 print:text-slate-700">
          <span className="font-semibold">NCERT:</span> {compact.reference}
        </div>
      )}
    </div>
  );
}

export default StandardSolutionView;
