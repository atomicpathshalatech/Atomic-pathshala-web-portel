"use client";

import React, { useEffect, useState } from "react";
import type {
  StudentGrowthCategories,
  StudentGrowthSummary,
} from "@/lib/social-studio/student-growth-service";
import {
  EmptyDataState,
  formatMetric,
  KpiCard,
  SectionHeader,
  SendToDesignerButton,
  SvgBarChart,
  SvgLineChart,
} from "./StudioCharts";
import { ShieldCheck } from "lucide-react";

export function StudentGrowthSection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [data, setData] = useState<StudentGrowthCategories | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedStudent, setSelectedStudent] = useState<StudentGrowthSummary | null>(null);
  const [categoryTab, setCategoryTab] = useState<
    "mostImproved" | "consistentPerformers" | "highestAccuracy" | "mostActiveLearners"
  >("mostImproved");

  useEffect(() => {
    fetch("/api/team/social-studio/student-growth")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data) {
          setData(res.data);
          const first =
            res.data.mostImproved?.[0] ?? res.data.allStudents?.[0] ?? null;
          setSelectedStudent(first);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="h-64 rounded-xl bg-slate-100 animate-pulse" />;
  }

  if (!data) {
    return <EmptyDataState message="Unable to load student growth analytics." />;
  }

  const activeList = data[categoryTab];

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Student Growth & Improvement Analytics"
        subtitle="Transparent progression tracking across comparable tests, DPPs, and attendance"
        action={
          selectedStudent && (
            <SendToDesignerButton
              label="Create Improvement Card"
              onClick={() =>
                onSendToDesigner({
                  title: selectedStudent.consentApproved
                    ? `${selectedStudent.displayName} — Growth Spotlight`
                    : `Student Improvement Spotlight (${selectedStudent.studentIdCode})`,
                  category: "STUDENT_IMPROVEMENT",
                  metrics: [
                    { label: "First Test", value: formatMetric(selectedStudent.firstTestScore) },
                    { label: "Latest Test", value: formatMetric(selectedStudent.latestTestScore) },
                    { label: "Score Change", value: selectedStudent.scoreDifference !== null ? `${selectedStudent.scoreDifference > 0 ? "+" : ""}${selectedStudent.scoreDifference}` : "Data unavailable" },
                    { label: "Avg Accuracy", value: formatMetric(selectedStudent.avgAccuracy, "%") },
                  ],
                })
              }
            />
          )
        }
      />

      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-slate-700 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#0B5ED7] shrink-0 mt-0.5" />
        <div>
          <span className="font-bold text-slate-900">Privacy & Fair-Comparison Policy:</span>{" "}
          {data.rules[categoryTab]}. Public graphics default to anonymized learner IDs unless student recognition consent is explicitly approved.
        </div>
      </div>

      {/* Category Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["mostImproved", `Most Improved (${data.mostImproved.length})`],
            ["consistentPerformers", `Consistent Performers (${data.consistentPerformers.length})`],
            ["highestAccuracy", `Highest Accuracy (${data.highestAccuracy.length})`],
            ["mostActiveLearners", `Most Active Learners (${data.mostActiveLearners.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCategoryTab(id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              categoryTab === id
                ? "bg-[#0B5ED7] text-white"
                : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Ranked List */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2 max-h-[540px] overflow-y-auto">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
            Select Learner to Inspect
          </div>
          {activeList.length === 0 ? (
            <EmptyDataState message="No learners meet the minimum criteria in this category yet." />
          ) : (
            activeList.map((st, idx) => (
              <button
                key={st.studentId}
                type="button"
                onClick={() => setSelectedStudent(st)}
                className={`w-full text-left rounded-lg border p-3 transition-colors ${
                  selectedStudent?.studentId === st.studentId
                    ? "border-[#0B5ED7] bg-blue-50/50"
                    : "border-slate-100 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    #{idx + 1} {st.displayName}
                  </span>
                  {st.scoreDifference !== null && (
                    <span
                      className={`text-xs font-bold ${
                        st.scoreDifference >= 0 ? "text-emerald-600" : "text-orange-600"
                      }`}
                    >
                      {st.scoreDifference >= 0 ? "+" : ""}
                      {st.scoreDifference}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {st.testCount} tests • Acc: {formatMetric(st.avgAccuracy, "%")} • DPPs: {st.dppSubmissions}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Selected Student Charts */}
        <div className="lg:col-span-2 space-y-4">
          {!selectedStudent ? (
            <EmptyDataState message="Select a learner from the left panel." />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <KpiCard variant="navy" label="First -> Latest" value={`${formatMetric(selectedStudent.firstTestScore)} -> ${formatMetric(selectedStudent.latestTestScore)}`} />
                <KpiCard label="Score Change" value={selectedStudent.scoreDifference !== null ? `${selectedStudent.scoreDifference >= 0 ? "+" : ""}${selectedStudent.scoreDifference}` : "Data unavailable"} subValue={selectedStudent.percentageChange !== null ? `${selectedStudent.percentageChange}%` : undefined} trend={selectedStudent.scoreDifference && selectedStudent.scoreDifference > 0 ? "positive" : "neutral"} />
                <KpiCard label="Accuracy Delta" value={selectedStudent.accuracyDelta !== null ? `${selectedStudent.accuracyDelta >= 0 ? "+" : ""}${selectedStudent.accuracyDelta}%` : "Data unavailable"} subValue={`Avg: ${formatMetric(selectedStudent.avgAccuracy, "%")}`} />
                <KpiCard label="Consistency / Streak" value={formatMetric(selectedStudent.consistencyScore, "%")} subValue={`Streak: ${selectedStudent.currentStreakDays}d • DPPs: ${selectedStudent.dppSubmissions}`} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-bold text-slate-700 mb-3">
                    Score Progression (%)
                  </div>
                  <SvgLineChart
                    data={selectedStudent.scoreProgression.map((p) => ({
                      label: p.testName.slice(0, 14),
                      value: p.percentage,
                    }))}
                  />
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-bold text-slate-700 mb-3">
                    Accuracy Progression (%)
                  </div>
                  <SvgLineChart
                    data={selectedStudent.scoreProgression.map((p) => ({
                      label: p.testName.slice(0, 14),
                      value: p.accuracy,
                    }))}
                    stroke="#16A34A"
                  />
                </div>
              </div>

              {selectedStudent.subjectProgress.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-bold text-slate-700 mb-3">
                    Subject-wise Latest Accuracy (%)
                  </div>
                  <SvgBarChart
                    data={selectedStudent.subjectProgress.map((sp) => ({
                      label: `${sp.subject}${sp.delta !== null ? ` (${sp.delta >= 0 ? "+" : ""}${sp.delta}%)` : ""}`,
                      value: sp.latestAccuracy ?? 0,
                    }))}
                    suffix="%"
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
