"use client";

import React from "react";
import { MathText } from "@/components/ai-chat/MathText";
import { isHindiMode } from "@/lib/ai-chat/language";
import type { RichBilingualQuestion } from "@/lib/ai-chat/practice-engine/types";

interface BilingualQuestionViewProps {
  question: RichBilingualQuestion;
  practiceLanguage?: string;
}

/**
 * Renders question stems, Assertion/Reason pairs, and multi-line statements.
 * - English mode (`en`): English-only (no Hindi).
 * - Hindi mode (`hi`): English first, Hindi translation immediately below each line.
 */
export function BilingualQuestionView({
  question,
  practiceLanguage = "hi",
}: BilingualQuestionViewProps) {
  const showHindi = isHindiMode(practiceLanguage);
  const rawText = question.text || "";
  const hasExplicitEn = typeof question.textEn === "string" && question.textEn.trim().length > 0;
  const rawIsHindiOnly = /[\u0900-\u097F]/.test(rawText) && !hasExplicitEn;
  const stemEn = hasExplicitEn ? question.textEn! : rawIsHindiOnly ? "" : rawText;
  const stemHi = showHindi ? (question.textHi || (rawIsHindiOnly ? rawText : "")) : "";
  const isAssertion =
    question.questionType === "assertion_reason" ||
    Boolean(question.assertionText || question.assertionEn);
  const assertionEn = question.assertionEn || question.assertionText || "";
  const assertionHi = showHindi ? question.assertionHi || "" : "";
  const reasonEn = question.reasonEn || question.reasonText || "";
  const reasonHi = showHindi ? question.reasonHi || "" : "";

  const bilingualStatements = question.statementsBilingual ?? [];
  const fallbackStatements = bilingualStatements.length === 0 ? question.statements ?? [] : [];
  const passageEn = question.passageEn || question.passage || "";
  const passageHi = showHindi ? question.passageHi || "" : "";
  const colI =
    question.columnIBilingual && question.columnIBilingual.length > 0
      ? question.columnIBilingual
      : (question.columnI ?? []).map((c) => ({ label: c.label, en: c.text, hi: "" }));
  const colII =
    question.columnIIBilingual && question.columnIIBilingual.length > 0
      ? question.columnIIBilingual
      : (question.columnII ?? []).map((c) => ({ label: c.label, en: c.text, hi: "" }));
  const colIII = (question.columnIII ?? []).map((c) => ({ label: c.label, en: c.text, hi: "" }));

  return (
    <div className="space-y-3">
      {passageEn.trim() && (
        <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-800 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
          <div>
            <MathText text={passageEn} />
          </div>
          {showHindi && passageHi.trim() && passageHi.trim() !== passageEn.trim() && (
            <div className="border-t border-slate-200/70 pt-1.5 text-[11px] text-slate-600 dark:border-slate-700/70 dark:text-slate-300">
              <MathText text={passageHi} />
            </div>
          )}
        </div>
      )}

      {(stemEn.trim() || stemHi.trim()) && (
        <div className="space-y-1.5">
          {stemEn.trim() ? (
            <div className="text-base font-medium leading-relaxed text-slate-900 dark:text-white">
              <MathText text={stemEn} />
            </div>
          ) : (
            <div className="inline-block rounded bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
              English statement pending for this legacy question
            </div>
          )}
          {showHindi && stemHi.trim() && stemHi.trim() !== stemEn.trim() && (
            <div className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              <MathText text={stemHi} />
            </div>
          )}
        </div>
      )}

      {isAssertion && (assertionEn || reasonEn) && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40">
          {assertionEn && (
            <div className="space-y-0.5 text-sm">
              <p className="text-slate-900 dark:text-white">
                <span className="font-bold">Assertion (A): </span>
                <MathText text={assertionEn} />
              </p>
              {showHindi && assertionHi && (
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
              {showHindi && reasonHi && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">कारण (R): </span>
                  <MathText text={reasonHi} />
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {bilingualStatements.length > 0 && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
          {bilingualStatements.map((st, idx) => {
            const label = st.label || ["I", "II", "III", "IV", "V"][idx] || String(idx + 1);
            return (
              <div
                key={idx}
                className="space-y-0.5 border-b border-slate-200/60 pb-2 last:border-b-0 last:pb-0 dark:border-slate-700/60"
              >
                <p className="text-sm text-slate-900 dark:text-white">
                  <span className="font-semibold">Statement {label}: </span>
                  <MathText text={st.en} />
                </p>
                {showHindi && st.hi && (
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

      {fallbackStatements.length > 0 && (
        <div className="space-y-1.5 pl-2">
          {fallbackStatements.map((st, idx) => (
            <div key={idx} className="text-sm text-slate-800 dark:text-slate-200">
              <MathText text={st} />
            </div>
          ))}
        </div>
      )}

      {(colI.length > 0 || colII.length > 0 || colIII.length > 0) && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40">
          <div className={`grid min-w-[420px] ${colIII.length > 0 ? "grid-cols-3" : "grid-cols-2"} gap-3 sm:min-w-0 print:min-w-0`}>
          {colI.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Column I{showHindi ? " / स्तंभ I" : ""}
              </div>
              {colI.map((item, idx) => (
                <div key={idx} className="space-y-0.5 rounded-lg bg-white/80 p-2 text-xs dark:bg-slate-900/60">
                  <div className="font-medium text-slate-900 dark:text-white">
                    {item.label ? `${item.label}. ` : `${String.fromCharCode(65 + idx)}. `}
                    <MathText text={item.en} />
                  </div>
                  {showHindi && item.hi?.trim() && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      <MathText text={item.hi} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {colII.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Column II{showHindi ? " / स्तंभ II" : ""}
              </div>
              {colII.map((item, idx) => (
                <div key={idx} className="space-y-0.5 rounded-lg bg-white/80 p-2 text-xs dark:bg-slate-900/60">
                  <div className="font-medium text-slate-900 dark:text-white">
                    {item.label ? `${item.label}. ` : `${["P", "Q", "R", "S"][idx] || idx + 1}. `}
                    <MathText text={item.en} />
                  </div>
                  {showHindi && item.hi?.trim() && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      <MathText text={item.hi} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {colIII.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Column III{showHindi ? " / स्तंभ III" : ""}
              </div>
              {colIII.map((item, idx) => (
                <div key={idx} className="space-y-0.5 rounded-lg bg-white/80 p-2 text-xs dark:bg-slate-900/60">
                  <div className="font-medium text-slate-900 dark:text-white">
                    {item.label ? `${item.label}. ` : `${["I", "II", "III", "IV"][idx] || idx + 1}. `}
                    <MathText text={item.en} />
                  </div>
                </div>
              ))}
            </div>
          )}
          </div>
        </div>
      )}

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
