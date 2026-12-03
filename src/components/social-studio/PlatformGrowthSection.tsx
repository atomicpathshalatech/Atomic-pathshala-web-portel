"use client";

import React, { useEffect, useState } from "react";
import type { PlatformGrowthData } from "@/lib/social-studio/platform-learning-service";
import {
  EmptyDataState,
  formatMetric,
  KpiCard,
  SectionHeader,
  SendToDesignerButton,
  SvgBarChart,
} from "./StudioCharts";
import { Award, CheckCircle2 } from "lucide-react";

export function PlatformGrowthSection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [period, setPeriod] = useState<"monthly" | "quarterly" | "yearly">("monthly");
  const [data, setData] = useState<PlatformGrowthData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/team/social-studio/platform-learning?mode=platform&period=${period}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data?.platformGrowth) {
          setData(res.data.platformGrowth);
        }
      })
      .finally(() => setLoading(false));
  }, [period]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Platform Growth Analytics"
        subtitle="Verified long-term growth, community milestones, and Monthly Platform Report"
        action={
          <div className="flex items-center gap-2">
            {(["monthly", "quarterly", "yearly"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                  period === p
                    ? "bg-[#0F172A] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {p}
              </button>
            ))}
            {data && (
              <SendToDesignerButton
                label="Generate Monthly Report"
                onClick={() =>
                  onSendToDesigner({
                    title: "ATOMIC PATHSHALA – MONTHLY PLATFORM REPORT",
                    category: "MONTHLY_GROWTH",
                    metrics: [
                      { label: "Registered Students", value: formatMetric(data.totals.registeredStudents) },
                      { label: "Active Learners (30d)", value: formatMetric(data.totals.activeLearners30d) },
                      { label: "Tests Conducted", value: formatMetric(data.totals.testsConducted) },
                      { label: "Question Bank", value: formatMetric(data.totals.questionBankSize) },
                      { label: "DPP Submissions", value: formatMetric(data.totals.dppSubmissions) },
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
        <EmptyDataState message="Unable to load platform growth metrics." />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KpiCard variant="navy" label="Registered Students" value={formatMetric(data.totals.registeredStudents)} subValue={`Active Accounts: ${data.totals.activeStudents}`} />
            <KpiCard variant="blue" label="Active Learners (30d)" value={formatMetric(data.totals.activeLearners30d)} subValue={`30d Enrollments: ${data.totals.newEnrollments30d}`} />
            <KpiCard label="Question Bank Size" value={formatMetric(data.totals.questionBankSize)} subValue={`Resources: ${data.totals.totalStudyResources}`} />
            <KpiCard label="Verified Learning Hours" value={data.totals.verifiedLearningHours !== null ? `${data.totals.verifiedLearningHours}h` : "Data unavailable"} subValue={`Live Classes: ${data.totals.liveClassesConducted}`} />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KpiCard label="Tests Conducted" value={formatMetric(data.totals.testsConducted)} subValue={`${data.totals.testAttempts} attempts`} />
            <KpiCard label="DPP Submissions" value={formatMetric(data.totals.dppSubmissions)} />
            <KpiCard label="Recorded Lectures" value={formatMetric(data.totals.recordedLectures)} />
            <KpiCard label="Active Batches / Courses" value={`${data.totals.activeBatches} / ${data.totals.availableCourses}`} />
          </div>

          {/* Milestones */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Platform Milestones (Real-Data Gated)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.milestones.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl border p-4 shadow-sm ${
                    m.reached ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">{m.title}</span>
                    {m.reached ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Award className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div className="mt-2 text-xs text-slate-600">
                    {m.currentValue.toLocaleString("en-IN")} / {m.threshold.toLocaleString("en-IN")} {m.metric}
                  </div>
                  <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${m.reached ? "bg-emerald-600" : "bg-[#0B5ED7]"}`}
                      style={{ width: `${m.progressPct}%` }}
                    />
                  </div>
                  {m.reached && (
                    <div className="mt-3">
                      <SendToDesignerButton
                        label="Celebrate Milestone"
                        onClick={() =>
                          onSendToDesigner({
                            title: `${m.title} Reached!`,
                            category: "PLATFORM_MILESTONE",
                            metrics: [
                              { label: m.metric, value: m.currentValue.toLocaleString("en-IN") },
                            ],
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-bold text-slate-700 mb-3">
                Student Growth Trend ({period})
              </div>
              <SvgBarChart
                data={data.trendSeries.map((t) => ({ label: t.label, value: t.students }))}
              />
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-bold text-slate-700 mb-3">
                Test Attempts Trend ({period})
              </div>
              <SvgBarChart
                data={data.trendSeries.map((t) => ({ label: t.label, value: t.attempts }))}
                barColor="#0F172A"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
