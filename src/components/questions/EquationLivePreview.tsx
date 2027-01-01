"use client";

import React, { useMemo } from "react";
import "katex/dist/katex.min.css";
import { renderFormulaContent, hasUnrenderedLatex } from "@/lib/test-portal/formula";

interface EquationLivePreviewProps {
  content: string;
  label?: string;
  className?: string;
  alwaysShow?: boolean;
}

/**
 * Live render preview for solution / statement editors.
 *
 * Uses the SAME renderer as the PDF/print pipeline (renderFormulaContent) so
 * the on-screen preview and the exported PDF are visually identical:
 * paragraphs, "Step N:" line breaks, bullet/numbered lists, headings, tables,
 * chemical notation and KaTeX math all render the same way in both places.
 */
export function EquationLivePreview({
  content,
  label = "Live Render Preview",
  className = "",
  alwaysShow = false,
}: EquationLivePreviewProps) {
  const html = useMemo(() => {
    try {
      return renderFormulaContent(content);
    } catch {
      return "";
    }
  }, [content]);

  // Honest badge: "Rendered" only when nothing raw (^{, _{, \cmd) is left in the
  // visible output; otherwise tell the teacher to check the formula (Problem 1).
  const rendered = useMemo(() => !hasUnrenderedLatex(html), [html]);

  // Render preview if there is content
  const hasMathOrFormula = useMemo(() => {
    if (!content || !content.trim()) return false;
    if (alwaysShow) return true;
    return (
      /!\[.*?\]\(.*?\)/.test(content) ||
      /[_{}\^\\\$]|->|=>|→|⇌|√|\/|[0-9]+[+-]|\b(frac|sqrt|alpha|beta|theta|pi|lambda|Delta|sin|cos|tan)\b/i.test(
        content
      )
    );
  }, [content, alwaysShow]);

  if (!hasMathOrFormula || !html) return null;

  return (
    <div
      className={`p-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs shadow-xs transition-all ${className}`}
    >
      <div className="flex items-center justify-between pb-1 mb-1 border-b border-slate-100">
        <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 flex items-center gap-1 font-mono">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-500" />
          {label} (Live Preview)
        </span>
        <span
          className={`text-[9px] px-1.5 py-0.5 rounded-md border font-bold ${
            rendered
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-amber-50 text-amber-700 border-amber-300"
          }`}
        >
          {rendered ? "Rendered" : "Check formula"}
        </span>
      </div>

      <div
        className="font-medium text-xs sm:text-sm leading-relaxed overflow-x-auto py-0.5 text-slate-800 solution-preview-body"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
