"use client";

import React from "react";
import { MathText } from "@/components/ai-chat/MathText";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";

interface BilingualQuestionViewProps {
  question: RichBilingualQuestion;
}

/**
 * Renders structured bilingual (English + Hindi) question stems,
 * Assertion/Reason pairs, and multi-line statements with clear hierarchy.
 */
export function BilingualQuestionView({ question }: BilingualQuestionViewProps) {
  const stemEn = question.textEn || question.text || "";
  const stemHi = question.textHi || "";
  const isAssertion = question.questionType === "assertion_reason" || Boolean(question.assertionText || question.assertionEn);
  const assertionEn = question.assertionEn || question.assertionText || "";
  const assertionHi = question.assertionHi || "";
  const reasonEn = question.reasonEn || question.reasonText || "";
  const reasonHi = question.reasonHi || "";

  const bilingualStatements = question.statementsBilingual ?? [];
  const fallbackStatements = bilingualStatements.length === 0 ? question.statements ?? [] : [];

  return (
    <div className="space-y-3">
      {/* Passage for case-based questions */}
      {question.passage?.trim() && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
          <MathText text={question.passage} />
        </div>
      )}

      {/* Stem */}
      {stemEn.trim() && (
        <div className="space-y-1.5">
          <div className="text-base font-medium leading-relaxed text-slate-900 dark:text-white">
            <MathText text={stemEn} />
          </div>
          {stemHi.trim() && stemHi.trim() !== stemEn.trim() && (
            <div className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              <MathText text={stemHi} />
            </div>
          )}
        </div>
      )}

      {/* Assertion & Reason */}
      {isAssertion && (assertionEn || reasonEn) && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40">
          {assertionEn && (
            <div className="space-y-0.5 text-sm">
              <p className="text-slate-900 dark:text-white">
                <span className="font-bold">Assertion (A): </span>
                <MathText text={assertionEn} />
              </p>
              {assertionHi && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">अभिकथन (A): </span>
                  <MathText text={assertionHi} />
                </p>
              )}
            </div>
          )}
          {reasonEn && (
            <div className="space-y-0.5 border-t border-slate-200/70 pt-2 text-sm dark:border-slate-700/70">
              <p className="text-slate-900 dark:text-white">
                <span className="font-bold">Reason (R): </span>
                <MathText text={reasonEn} />
              </p>
              {reasonHi && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">कारण (R): </span>
                  <MathText text={reasonHi} />
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bilingual Statements */}
      {bilingualStatements.length > 0 && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
          {bilingualStatements.map((st, idx) => {
            const label = st.label || ["I", "II", "III", "IV", "V"][idx] || String(idx + 1);
            return (
              <div key={idx} className="space-y-0.5 border-b border-slate-200/60 pb-2 last:border-b-0 last:pb-0 dark:border-slate-700/60">
                <p className="text-sm text-slate-900 dark:text-white">
                  <span className="font-semibold">Statement {label}: </span>
                  <MathText text={st.en} />
                </p>
                {st.hi && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold">कथन {label}: </span>
                    <MathText text={st.hi} />
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Fallback single-language statements if bilingual array is absent */}
      {fallbackStatements.length > 0 && (
        <div className="space-y-1.5 pl-2">
          {fallbackStatements.map((st, idx) => (
            <div key={idx} className="text-sm text-slate-800 dark:text-slate-200">
              <MathText text={st} />
            </div>
          ))}
        </div>
      )}

      {/* Verified diagram/image */}
      {question.imageUrl && (
        <div className="flex justify-center rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
          <img
            src={question.imageUrl}
            alt={question.imageAlt || "Question diagram"}
            className="max-h-64 object-contain"
          />
        </div>
      )}
    </div>
  );
}
