"use client";

import React, { useEffect, useState } from "react";
import type { LearningActivityReportData } from "@/lib/social-studio/platform-learning-service";
import {
  EmptyDataState,
  formatMetric,
  KpiCard,
  SectionHeader,
  SendToDesignerButton,
  SvgBarChart,
} from "./StudioCharts";
import { Info } from "lucide-react";

export function LearningActivitySection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [preset, setPreset] = useState("7d");
  const [data, setData] = useState<LearningActivityReportData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/team/social-studio/platform-learning?mode=learning&preset=${preset}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data?.learningActivity) {
          setData(res.data.learningActivity);
        }
      })
      .finally(() => setLoading(false));
  }, [preset]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Learning Activity Reports"
        subtitle={data ? `Engagement & study consistency • ${data.rangeLabel}` : "Weekly & Monthly Learning Activity"}
        action={
          <div className="flex items-center gap-2">
            {(["7d", "30d", "this_month", "prev_month"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  preset === p
                    ? "bg-[#0B5ED7] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {p === "7d" ? "Weekly (7d)" : p === "30d" ? "Monthly (30d)" : p.replace("_", " ")}
              </button>
            ))}
            {data && (
              <SendToDesignerButton
                label="Create Learning Report"
                onClick={() =>
                  onSendToDesigner({
                    title: `Learning Activity Report (${data.rangeLabel})`,
                    category: "WEEKLY_LEARNING",
                    metrics: [
                      { label: "Test Submissions", value: formatMetric(data.testParticipationCount) },
                      { label: "DPP Submissions", value: formatMetric(data.dppParticipationCount) },
                      { label: "Lecture Completions", value: formatMetric(data.lectureCompletions) },
                      { label: "Live Attendance", value: formatMetric(data.liveAttendanceCount) },
                    ],
                  })
                }
              />
            )}
          </div>
        }
      />

      {loading ? (
        <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
      ) : !data ? (
        <EmptyDataState message="Unable to load learning activity data." />
      ) : (
        <div className="space-y-6">
          {data.missingDataNotices.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 space-y-1">
              {data.missingDataNotices.map((msg, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Info className="w-4 h-4 shrink-0" />
                  <span>{msg}</span>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KpiCard variant="navy" label="Lecture Completions" value={formatMetric(data.lectureCompletions)} />
            <KpiCard label="Verified Watch Time" value={data.verifiedWatchTimeSec !== null ? `${Math.round(data.verifiedWatchTimeSec / 60)} min` : "Data unavailable"} subValue={data.avgStudyTimePerActiveLearnerSec ? `Avg/learner: ${Math.round(data.avgStudyTimePerActiveLearnerSec / 60)}m` : undefined} />
            <KpiCard label="DPP & Test Submissions" value={`${data.dppParticipationCount} / ${data.testParticipationCount}`} subValue={`Practice Quizzes: ${data.questionPracticeCount}`} />
            <KpiCard label="Live Attendance / Streaks" value={formatMetric(data.liveAttendanceCount)} subValue={`Active streaks: ${data.activeStreakStudents} (${formatMetric(data.avgStreakDays, "d avg")})`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-bold text-slate-700 mb-3">Most Active Days</div>
              <SvgBarChart
                data={data.mostActiveDays.map((d) => ({
                  label: d.date,
                  value: d.totalEvents,
                }))}
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-bold text-slate-700 mb-3">
                Daily Activity Breakdown (Tests + DPPs + Watches)
              </div>
              <SvgBarChart
                data={data.dailyActivitySeries.slice(-10).map((d) => ({
                  label: d.date,
                  value: d.tests + d.dpps + d.watches + d.attendance,
                }))}
                barColor="#0F172A"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
