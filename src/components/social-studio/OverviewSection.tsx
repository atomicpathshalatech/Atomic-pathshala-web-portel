"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { OverviewAnalyticsResult } from "@/lib/social-studio/overview-service";
import type { StudioDatePreset } from "@/lib/social-studio/types";
import {
  formatMetric,
  KpiCard,
  SectionHeader,
  SendToDesignerButton,
  SvgBarChart,
  SvgDonutChart,
  SvgLineChart,
} from "./StudioCharts";
import { RefreshCw, Lock } from "lucide-react";

const DATE_PRESETS: Array<{ id: StudioDatePreset; label: string }> = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "Last 7 Days" },
  { id: "30d", label: "Last 30 Days" },
  { id: "90d", label: "Last 90 Days" },
  { id: "this_month", label: "This Month" },
  { id: "prev_month", label: "Previous Month" },
  { id: "all_time", label: "All Time" },
  { id: "custom", label: "Custom" },
];

const PALETTE = ["#0B5ED7", "#38BDF8", "#0F172A", "#16A34A", "#EA580C", "#6366F1"];

export function OverviewSection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [preset, setPreset] = useState<StudioDatePreset>("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [batchId, setBatchId] = useState("");
  const [courseId, setCourseId] = useState("");
  const [subject, setSubject] = useState("");
  const [studentClass, setStudentClass] = useState("");
  const [category, setCategory] = useState("");

  const [data, setData] = useState<OverviewAnalyticsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ preset });
      if (preset === "custom" && from) params.set("from", from);
      if (preset === "custom" && to) params.set("to", to);
      if (batchId) params.set("batchId", batchId);
      if (courseId) params.set("courseId", courseId);
      if (subject) params.set("subject", subject);
      if (studentClass) params.set("class", studentClass);
      if (category) params.set("category", category);

      const res = await fetch(`/api/team/social-studio/overview?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Failed to load overview analytics");
      }
      setData(json.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading overview");
    } finally {
      setLoading(false);
    }
  }, [preset, from, to, batchId, courseId, subject, studentClass, category]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Overview Analytics Dashboard"
        subtitle={
          data
            ? `Real-time platform metrics • ${data.range.label}`
            : "Centralized Atomic Pathshala analytics from live database records"
        }
        action={
          <>
            <button
              type="button"
              onClick={fetchOverview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            {data && (
              <SendToDesignerButton
                label="Create Monthly Report Graphic"
                onClick={() =>
                  onSendToDesigner({
                    title: `Atomic Pathshala — Platform Snapshot (${data.range.label})`,
                    category: "MONTHLY_GROWTH",
                    metrics: [
                      { label: "Registered Students", value: formatMetric(data.studentGrowth.totalRegistered) },
                      { label: "Active Learners", value: formatMetric(data.studentGrowth.activeLearnersInRange) },
                      { label: "Test Attempts", value: formatMetric(data.academicPerformance.totalTestAttempts) },
                      { label: "Question Bank", value: formatMetric(data.platformContent.totalQuestions) },
                      { label: "DPP Submissions", value: formatMetric(data.learningActivity.dppSubmissions) },
                    ],
                  })
                }
              />
            )}
          </>
        }
      />

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPreset(p.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                preset === p.id
                  ? "bg-[#0B5ED7] text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === "custom" && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              From:
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
              />
            </label>
            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              To:
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
              />
            </label>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
          <select
            value={batchId}
            onChange={(e) => setBatchId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="">All Batches</option>
            {data?.filterOptions.batches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>

          <select
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="">All Courses</option>
            {data?.filterOptions.courses.map((c) => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>

          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="">All Subjects</option>
            {data?.filterOptions.subjects.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            value={studentClass}
            onChange={(e) => setStudentClass(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="">All Classes</option>
            {data?.filterOptions.classes.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="">All Target Exams</option>
            {data?.filterOptions.categories.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : data ? (
        <div className="space-y-8">
          {/* A. STUDENT GROWTH */}
          <section className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              A. Student Growth & Distribution
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <KpiCard variant="navy" label="Total Registered" value={formatMetric(data.studentGrowth.totalRegistered)} subValue={`${formatMetric(data.studentGrowth.totalActive)} active accounts`} />
              <KpiCard variant="blue" label="Active Learners (Range)" value={formatMetric(data.studentGrowth.activeLearnersInRange)} subValue={`Retention: ${formatMetric(data.studentGrowth.retentionRate, "%")}`} />
              <KpiCard label="New Registrations" value={formatMetric(data.studentGrowth.newRegistrationsInRange)} subValue={`Today: ${data.studentGrowth.dailyRegistrationsToday} • 7d: ${data.studentGrowth.weeklyRegistrations}`} />
              <KpiCard label="Paid vs Free" value={`${formatMetric(data.studentGrowth.paidStudents)} / ${formatMetric(data.studentGrowth.freeStudents)}`} subValue={`Conversion: ${formatMetric(data.studentGrowth.enrollmentConversionRate, "%")}`} trend="positive" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Daily Registrations</div>
                <SvgLineChart
                  data={data.studentGrowth.dailyRegistrationSeries.map((d) => ({
                    label: d.date,
                    value: d.count,
                  }))}
                />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Monthly Growth (6M)</div>
                <SvgBarChart
                  data={data.studentGrowth.monthlyGrowthSeries.map((m) => ({
                    label: m.month,
                    value: m.count,
                  }))}
                />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Batch Distribution</div>
                <SvgDonutChart
                  data={data.studentGrowth.batchDistribution.map((b, i) => ({
                    label: b.name,
                    value: b.count,
                    color: PALETTE[i % PALETTE.length]!,
                  }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Class Distribution</div>
                <SvgBarChart
                  data={data.studentGrowth.classDistribution.map((c) => ({
                    label: c.label,
                    value: c.count,
                  }))}
                  barColor="#38BDF8"
                />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Active vs Inactive Learners</div>
                <SvgDonutChart
                  data={[
                    { label: "Active Learners", value: data.studentGrowth.activeVsInactive.active, color: "#16A34A" },
                    { label: "Inactive", value: data.studentGrowth.activeVsInactive.inactive, color: "#94A3B8" },
                  ]}
                />
              </div>
            </div>
          </section>

          {/* B. ACADEMIC PERFORMANCE */}
          <section className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              B. Academic Performance
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <KpiCard variant="navy" label="Tests Conducted" value={formatMetric(data.academicPerformance.totalTestsConducted)} subValue={`${formatMetric(data.academicPerformance.totalTestAttempts)} total attempts`} />
              <KpiCard label="Unique Test Takers" value={formatMetric(data.academicPerformance.uniqueStudentsAppearing)} subValue={`Completion: ${formatMetric(data.academicPerformance.averageCompletionRate, "%")}`} />
              <KpiCard label="Average Score" value={formatMetric(data.academicPerformance.averageTestScore)} subValue={`Highest: ${formatMetric(data.academicPerformance.highestScore)}`} />
              <KpiCard label="Average Accuracy" value={formatMetric(data.academicPerformance.averageAccuracy, "%")} trend="positive" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Subject-wise Accuracy (%)</div>
                <SvgBarChart
                  data={data.academicPerformance.subjectPerformance.map((s) => ({
                    label: `${s.subject} (${s.attempts} attempts)`,
                    value: s.avgAccuracy ?? 0,
                  }))}
                  suffix="%"
                />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold text-slate-700 mb-3">Test Score Percentage Distribution</div>
                <SvgBarChart
                  data={data.academicPerformance.scoreDistribution.map((b) => ({
                    label: b.bucket,
                    value: b.count,
                  }))}
                  barColor="#0F172A"
                />
              </div>
            </div>
          </section>

          {/* C. LEARNING ACTIVITY */}
          <section className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              C. Learning Activity
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <KpiCard label="Lectures Uploaded" value={formatMetric(data.learningActivity.totalLecturesUploaded)} subValue={`Recorded: ${data.learningActivity.totalRecordedLectures} • Live: ${data.learningActivity.totalLiveLectures}`} />
              <KpiCard label="Verified Watch Time" value={data.learningActivity.totalLearningTimeSec !== null ? `${Math.round(data.learningActivity.totalLearningTimeSec / 3600)}h` : "Data unavailable"} subValue={`Views: ${formatMetric(data.learningActivity.totalLectureViews)}`} />
              <KpiCard label="DPPs Created / Submitted" value={`${data.learningActivity.dppsCreated} / ${data.learningActivity.dppSubmissions}`} subValue={`Practice Quizzes: ${data.learningActivity.questionPracticeAttempts}`} />
              <KpiCard label="Live Attendance" value={formatMetric(data.learningActivity.attendanceCount)} subValue={`Rate: ${formatMetric(data.learningActivity.attendancePercentage, "%")}`} />
            </div>
          </section>

          {/* D. PLATFORM CONTENT */}
          <section className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              D. Platform Content Inventory
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <KpiCard variant="navy" label="Question Bank" value={formatMetric(data.platformContent.totalQuestions)} subValue={`Bilingual: ${data.platformContent.bilingualQuestions}`} />
              <KpiCard label="English / Hindi Only" value={`${data.platformContent.englishQuestions} / ${data.platformContent.hindiQuestions}`} />
              <KpiCard label="Study Materials" value={formatMetric(data.platformContent.totalStudyMaterials)} subValue={`Recorded Lectures: ${data.platformContent.availableRecordedLectures}`} />
              <KpiCard label="Tests & DPPs" value={`${data.platformContent.totalTests} / ${data.platformContent.totalDpps}`} />
            </div>
          </section>

          {/* E. BUSINESS & ENROLLMENT */}
          <section className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              E. Business & Enrollment
            </h3>
            {!data.business.authorized ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 flex items-center gap-3 text-sm text-slate-600">
                <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                Financial and revenue metrics are restricted to authorized Admin / Finance roles.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <KpiCard variant="navy" label="Revenue Collected (Range)" value={data.business.revenueCollectedInRange !== null ? `₹${data.business.revenueCollectedInRange.toLocaleString("en-IN")}` : "Data unavailable"} trend="positive" />
                  <KpiCard label="Paid Enrollments" value={formatMetric(data.business.totalPaidEnrollments)} subValue={`Active Subs: ${formatMetric(data.business.totalActiveSubscriptions)}`} />
                  <KpiCard label="Pending Payments" value={formatMetric(data.business.pendingPaymentsCount)} subValue={data.business.pendingPaymentsAmount !== null ? `₹${data.business.pendingPaymentsAmount.toLocaleString("en-IN")}` : undefined} trend="warning" />
                  <KpiCard label="Payment Success Rate" value={formatMetric(data.business.paymentSuccessRate, "%")} subValue={`Coupons Used: ${formatMetric(data.business.couponUsageCount)}`} />
                </div>
                {data.business.courseSales.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="text-xs font-bold text-slate-700 mb-3">Course / Batch Sales (₹)</div>
                    <SvgBarChart
                      data={data.business.courseSales.map((c) => ({
                        label: `${c.name} (${c.orders} orders)`,
                        value: c.revenue,
                      }))}
                      barColor="#16A34A"
                    />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
