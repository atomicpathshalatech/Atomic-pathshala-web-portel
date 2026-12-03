"use client";

import React, { useEffect, useState } from "react";
import type { SubjectReportData } from "@/lib/social-studio/subject-chapter-service";
import {
  EmptyDataState,
  formatMetric,
  KpiCard,
  SectionHeader,
  SendToDesignerButton,
  SvgBarChart,
} from "./StudioCharts";

export function SubjectChapterSection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [subjects, setSubjects] = useState<SubjectReportData[]>([]);
  const [rangeLabel, setRangeLabel] = useState("Last 30 Days");
  const [preset, setPreset] = useState("30d");
  const [activeSubject, setActiveSubject] = useState("Physics");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/team/social-studio/subject-chapter?preset=${preset}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data) {
          setSubjects(res.data.subjects ?? []);
          setRangeLabel(res.data.rangeLabel ?? "Last 30 Days");
        }
      })
      .finally(() => setLoading(false));
  }, [preset]);

  const current =
    subjects.find((s) => s.subject.toLowerCase() === activeSubject.toLowerCase()) ??
    subjects[0];

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Subject & Chapter Analytics"
        subtitle={`Physics, Chemistry & Biology diagnostics from actual test responses • ${rangeLabel}`}
        action={
          <div className="flex items-center gap-2">
            {(["7d", "30d", "90d", "all_time"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                  preset === p
                    ? "bg-[#0B5ED7] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {p === "all_time" ? "All" : p.toUpperCase()}
              </button>
            ))}
          </div>
        }
      />

      <div className="flex gap-2">
        {["Physics", "Chemistry", "Biology"].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setActiveSubject(s)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeSubject === s
                ? "bg-[#0F172A] text-white"
                : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
      ) : !current ? (
        <EmptyDataState message="No subject response data available." />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KpiCard variant="navy" label={`${current.subject} Accuracy`} value={formatMetric(current.avgAccuracy, "%")} />
            <KpiCard label="Questions Attempted" value={formatMetric(current.totalQuestionsAttempted)} />
            <KpiCard label="Correct Responses" value={formatMetric(current.correctResponses)} trend="positive" />
            <KpiCard label="Incorrect Responses" value={formatMetric(current.incorrectResponses)} trend="warning" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-bold text-emerald-700 mb-3">
                Strongest Chapters (≥3 attempts)
              </div>
              <SvgBarChart
                data={current.strongestChapters.map((c) => ({
                  label: `${c.chapter} (${c.attempted} Qs)`,
                  value: c.accuracy,
                }))}
                barColor="#16A34A"
                suffix="%"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-bold text-orange-700 mb-3">
                Weakest / Challenging Chapters (≥3 attempts)
              </div>
              <SvgBarChart
                data={current.weakestChapters.map((c) => ({
                  label: `${c.chapter} (${c.attempted - c.correct} wrong)`,
                  value: c.accuracy,
                }))}
                barColor="#EA580C"
                suffix="%"
              />
            </div>
          </div>

          {/* Shareable Report Presets */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Ready-to-Share Subject Graphics
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {current.shareablePresets.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900">{p.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{p.subtitle}</div>
                    <div className="mt-2 text-lg font-extrabold text-[#0B5ED7]">
                      {p.headlineMetric}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <SendToDesignerButton
                      label="Open in Graphic Designer"
                      onClick={() =>
                        onSendToDesigner({
                          title: p.title,
                          category: "SUBJECT_PERFORMANCE",
                          metrics: [
                            { label: "Subject Accuracy", value: p.headlineMetric },
                            ...p.items,
                          ],
                        })
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
