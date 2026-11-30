"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck, RefreshCw, AlertTriangle, CheckCircle2 } from "lucide-react";
import { ContentQualityScore, OUTPUT_LANGUAGES, TEXT_CONTENT_TYPES } from "@/lib/ai-studio/authenticity/types";

export function QualityCheckPanel() {
  const [text, setText] = useState("");
  const [contentType, setContentType] = useState("YouTube Description");
  const [language, setLanguage] = useState("Hinglish – English Script Only");
  const [targetAudience, setTargetAudience] = useState("NEET UG Students");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ContentQualityScore | null>(null);

  const handleAnalyze = async () => {
    if (text.trim().length < 5) {
      toast.error("Paste at least 5 characters to run a quality check.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/team/content-studio/authenticity/text/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, contentType, language, targetAudience }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Analysis failed");
      setResult(json.data.qualityAssessment);
      toast.success("Content Quality Assessment complete");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to analyze");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#0050cb]" />
          Content Quality Check
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            value={contentType}
            onChange={(e) => setContentType(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            {TEXT_CONTENT_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            {OUTPUT_LANGUAGES.map((l) => <option key={l}>{l}</option>)}
          </select>
          <input
            type="text"
            value={targetAudience}
            onChange={(e) => setTargetAudience(e.target.value)}
            placeholder="Target Audience"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>
        <textarea
          rows={14}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste any draft, script, caption, WhatsApp announcement, or website copy to evaluate editorial quality, naturalness, repetition, and brand consistency..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-sm"
        />
        <button
          type="button"
          disabled={loading}
          onClick={handleAnalyze}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0050cb] hover:bg-[#0040a8] text-white py-2.5 text-xs font-semibold disabled:opacity-60"
        >
          {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          {loading ? "Evaluating Quality..." : "Run Content Quality Assessment"}
        </button>
      </div>

      <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        {!result ? (
          <div className="py-20 text-center text-xs text-slate-500">
            Paste content on the left and run the assessment to inspect clarity, readability, natural flow, tone consistency, repetition, SEO, and brand alignment.
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-semibold">{result.label}</h4>
                <p className="text-xs text-slate-500 mt-0.5">{result.summary}</p>
              </div>
              <div className="text-2xl font-bold text-[#0050cb]">{result.overallScore}/100</div>
            </div>
            <p className="text-[11px] text-slate-500 bg-slate-50 dark:bg-slate-800/60 p-2 rounded-lg">
              {result.disclaimer}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(result.metrics).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-slate-100 dark:border-slate-800 p-2.5 space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="capitalize">{k.replace(/([A-Z])/g, " $1")}</span>
                    <span>{v.score}/100</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full bg-[#0050cb] rounded-full" style={{ width: `${v.score}%` }} />
                  </div>
                  <p className="text-[11px] text-slate-500">{v.reason}</p>
                </div>
              ))}
            </div>
            {result.strengths.length > 0 && (
              <div className="space-y-1">
                <div className="text-xs font-semibold flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Strengths
                </div>
                <ul className="list-disc pl-4 text-xs text-slate-600 dark:text-slate-400">
                  {result.strengths.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
            )}
            {result.issues.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold flex items-center gap-1 text-amber-700">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Actionable Editorial Issues
                </div>
                {result.issues.map((iss, i) => (
                  <div key={i} className="rounded-lg border border-amber-200/70 bg-amber-50/40 dark:bg-amber-950/20 p-2 text-xs">
                    <div className="font-semibold">{iss.category} ({iss.severity})</div>
                    <div className="text-slate-600 dark:text-slate-400">{iss.explanation}</div>
                    <div className="text-[#0050cb]">Suggestion: {iss.suggestion}</div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
