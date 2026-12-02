"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Clock,
  CheckCircle2,
  XCircle,
  BookOpen,
  FileCheck2,
  HelpCircle,
  Sparkles,
  Activity,
  Download,
  Monitor,
  Smartphone,
  Target,
  Award,
  Layers,
} from "lucide-react";
import type { StudentIntelligenceProfile } from "@/lib/analytics/student-analytics";
import type { DateRangePreset } from "@/lib/analytics/ist-dates";

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return "0m";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}

function formatIST(d: string | Date | null): string {
  if (!d) return "Never";
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

type TabKey =
  | "overview"
  | "logins"
  | "activity"
  | "academic"
  | "tests"
  | "doubts"
  | "guru";

export function StudentIntelligenceDashboard({
  initial,
}: {
  initial: StudentIntelligenceProfile;
}) {
  const [data, setData] = useState<StudentIntelligenceProfile>(initial);
  const [tab, setTab] = useState<TabKey>("overview");
  const [range, setRange] = useState<DateRangePreset>(initial.range || "last_30_days");
  const [loadingRange, setLoadingRange] = useState(false);

  const student = data.base.student;
  const sub = data.base.subscription;

  async function handleRangeChange(nextRange: DateRangePreset) {
    setRange(nextRange);
    setLoadingRange(true);
    try {
      const res = await fetch(
        `/api/admin/analytics/student/${student.id}?range=${encodeURIComponent(nextRange)}`
      );
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setLoadingRange(false);
    }
  }

  function exportLoginCSV() {
    const header = [
      "Type",
      "Status",
      "Device",
      "OS",
      "Browser",
      "IP",
      "Login At (IST)",
      "Active Seconds",
      "Failure Reason",
    ];
    const rows = data.loginHistory.map((l) => [
      l.type,
      l.status,
      l.deviceType || "",
      l.os || "",
      l.browser || "",
      l.ipAddress || "",
      formatIST(l.loginAt),
      String(l.activeSeconds || 0),
      l.failureReason || "",
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `student-${student.studentIdCode}-activity.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "logins", label: `Login History (${data.loginHistory.length})` },
    { key: "activity", label: "Learning Activity" },
    { key: "academic", label: "Academic Performance" },
    { key: "tests", label: `Tests (${data.base.tests.totalAttempts})` },
    { key: "doubts", label: `Doubts (${data.doubtAnalytics.totalAsked})` },
    { key: "guru", label: `Atomic Guru (${data.atomicGuru.userQuestionsCount})` },
  ];

  const maxDailySec = Math.max(
    ...data.activitySummary.dailyActivity.map((d) => d.activeSeconds),
    60
  );

  return (
    <div className="space-y-4">
      {/* Compact Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/team/students"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Students
        </Link>

        <div className="flex items-center gap-2">
          <select
            value={range}
            onChange={(e) => handleRangeChange(e.target.value as DateRangePreset)}
            disabled={loadingRange}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700 font-medium"
          >
            <option value="today">Today (IST)</option>
            <option value="last_7_days">Last 7 Days</option>
            <option value="last_30_days">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="all_time">All Time</option>
          </select>
          <button
            type="button"
            onClick={exportLoginCSV}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Compact Student Profile Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center text-lg font-bold shrink-0">
            {(student.name || "S").charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-bold text-slate-900 truncate">
                {student.name || "Unnamed Student"}
              </h1>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  data.activitySummary.isOnlineNow
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    data.activitySummary.isOnlineNow ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                  }`}
                />
                {data.activitySummary.isOnlineNow ? "Online Now" : "Offline"}
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                {student.targetExam || "NEET/JEE"} · Class {student.class || "—"}
              </span>
              {sub?.isActive && (
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  {sub.plan}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-1">
              <span>ID: {student.studentIdCode}</span>
              {student.email && <span>{student.email}</span>}
              {student.phone && <span>{student.phone}</span>}
              <span>Last Login: {formatIST(data.activitySummary.lastLoginAt)}</span>
              <span>Last Active: {formatIST(data.activitySummary.lastActiveAt)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 shrink-0">
          {data.base.batches.length > 0 ? (
            data.base.batches.map((b) => (
              <span
                key={b.id}
                className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
              >
                <Layers className="w-3 h-3 text-blue-600" />
                {b.name}
              </span>
            ))
          ) : (
            <span className="text-xs text-slate-400">No active batch</span>
          )}
        </div>
      </div>

      {/* 9-KPI Intelligence Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 gap-2.5">
        <KpiBox
          label="Total Logins"
          value={String(data.activitySummary.totalLogins)}
          sub={`${data.activitySummary.failedLogins} failed`}
        />
        <KpiBox
          label="Time Spent"
          value={formatDuration(data.activitySummary.totalTimeSpentSec)}
          sub={`Today: ${formatDuration(data.activitySummary.todayActiveSec)}`}
        />
        <KpiBox
          label="Avg Session"
          value={formatDuration(data.activitySummary.avgSessionDurationSec)}
          sub={`7d: ${formatDuration(data.activitySummary.weekActiveSec)}`}
        />
        <KpiBox
          label="Lectures"
          value={`${data.base.lectures.completedCount}/${data.base.lectures.assignedCount}`}
          sub={`Watch: ${formatDuration(data.lectureAnalytics.totalWatchSec)}`}
        />
        <KpiBox
          label="Attendance"
          value={
            data.base.attendance.attendancePercentage !== null
              ? `${data.base.attendance.attendancePercentage}%`
              : "—"
          }
          sub={`${data.base.attendance.classesJoined}/${data.base.attendance.classesHeld} classes`}
        />
        <KpiBox
          label="Practice Qs"
          value={String(data.questionPractice.questionsAttempted)}
          sub={
            data.questionPractice.accuracyPercent !== null
              ? `${data.questionPractice.accuracyPercent}% acc`
              : "No quizzes"
          }
        />
        <KpiBox
          label="Tests & Rank"
          value={
            data.base.tests.averageAccuracy !== null
              ? `${data.base.tests.averageAccuracy}%`
              : "—"
          }
          sub={
            data.base.rank.batchRank
              ? `Rank #${data.base.rank.batchRank}/${data.base.rank.batchSize}`
              : `${data.base.tests.totalAttempts} attempts`
          }
        />
        <KpiBox
          label="Doubts"
          value={`${data.doubtAnalytics.resolved}/${data.doubtAnalytics.totalAsked}`}
          sub={`${data.doubtAnalytics.open} open`}
        />
        <KpiBox
          label="Atomic Guru"
          value={String(data.atomicGuru.userQuestionsCount)}
          sub="AI prompts"
        />
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 pb-px">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3 py-2 text-xs font-semibold whitespace-nowrap border-b-2 transition ${
              tab === t.key
                ? "border-blue-600 text-blue-700"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* 14-day Daily Activity */}
          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">14-Day Activity Trend (IST)</h2>
                <p className="text-[11px] text-slate-500">
                  Active time &amp; tracked learning events per day
                </p>
              </div>
              {data.activitySummary.mostActiveModule && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                  Top Module: {data.activitySummary.mostActiveModule}
                </span>
              )}
            </div>
            <div className="flex items-end gap-1.5 h-32 pt-2">
              {data.activitySummary.dailyActivity.map((d) => {
                const pct = Math.max(4, Math.round((d.activeSeconds / maxDailySec) * 100));
                return (
                  <div key={d.dateKey} className="flex-1 flex flex-col items-center gap-1 group">
                    <div className="w-full flex items-end justify-center h-24">
                      <div
                        title={`${d.dateKey}: ${formatDuration(d.activeSeconds)} (${d.eventsCount} events)`}
                        style={{ height: `${pct}%` }}
                        className={`w-full max-w-[20px] rounded-t transition ${
                          d.activeSeconds > 0 ? "bg-blue-500 group-hover:bg-blue-600" : "bg-slate-100"
                        }`}
                      />
                    </div>
                    <span className="text-[9px] text-slate-400">{d.dateKey.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Academic Personal Details & Strengths */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Profile &amp; Academic Snapshot</h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Enrollment #</div>
                <div className="font-semibold text-slate-800 truncate">{student.enrollmentNumber}</div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">City / State</div>
                <div className="font-semibold text-slate-800 truncate">
                  {[student.city, student.state].filter(Boolean).join(", ") || "—"}
                </div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Week Active</div>
                <div className="font-semibold text-slate-800">
                  {formatDuration(data.activitySummary.weekActiveSec)}
                </div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Month Active</div>
                <div className="font-semibold text-slate-800">
                  {formatDuration(data.activitySummary.monthActiveSec)}
                </div>
              </div>
            </div>

            {data.base.weakZones.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold text-rose-700 mb-1">Focus Areas (Weak Chapters)</div>
                <div className="space-y-1">
                  {data.base.weakZones.slice(0, 3).map((z, idx) => (
                    <div key={idx} className="flex justify-between text-xs bg-rose-50/60 px-2 py-1 rounded">
                      <span className="text-slate-700 truncate">{z.subject} · {z.chapter}</span>
                      <span className="font-semibold text-rose-700">{z.accuracy}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "logins" && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Login &amp; Session History</h2>
            <span className="text-xs text-slate-500">
              {data.activitySummary.totalLogins} successful · {data.activitySummary.failedLogins} failed
            </span>
          </div>
          {data.loginHistory.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-400">No login events recorded in this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 text-left">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Status</th>
                    <th className="px-4 py-2 font-semibold">Login Time (IST)</th>
                    <th className="px-4 py-2 font-semibold">Device / OS</th>
                    <th className="px-4 py-2 font-semibold">IP Address</th>
                    <th className="px-4 py-2 font-semibold">Active Duration</th>
                    <th className="px-4 py-2 font-semibold">Last Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.loginHistory.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        {row.success ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            {row.status}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold">
                            <XCircle className="w-3 h-3" />
                            FAILED {row.failureReason ? `(${row.failureReason})` : ""}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{formatIST(row.loginAt)}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          {row.deviceType === "Mobile" ? (
                            <Smartphone className="w-3 h-3 text-slate-400" />
                          ) : (
                            <Monitor className="w-3 h-3 text-slate-400" />
                          )}
                          {[row.deviceType, row.os, row.browser].filter(Boolean).join(" · ") || "Unknown"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                        {row.ipAddress || "—"}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-800">
                        {formatDuration(row.activeSeconds)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500">
                        {row.lastActiveAt ? formatIST(row.lastActiveAt) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "activity" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-blue-600" />
              Time by Module
            </h2>
            {data.learningActivity.moduleBreakdown.length === 0 ? (
              <p className="text-xs text-slate-400">No module activity tracked yet.</p>
            ) : (
              <div className="space-y-2">
                {data.learningActivity.moduleBreakdown.map((m) => (
                  <div key={m.module} className="flex items-center justify-between text-xs p-2 rounded bg-slate-50">
                    <span className="font-semibold text-slate-700">{m.module}</span>
                    <span className="text-slate-500">
                      {m.count} events · {formatDuration(m.totalSec)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Recent Activity Events</h2>
            {data.learningActivity.recentEvents.length === 0 ? (
              <p className="text-xs text-slate-400">No recent events in this period.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {data.learningActivity.recentEvents.map((ev) => (
                  <div key={ev.id} className="py-2 flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800">{ev.eventType}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="text-blue-700 font-medium">{ev.module}</span>
                      {ev.path && <span className="ml-2 text-slate-400 truncate">{ev.path}</span>}
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">{formatIST(ev.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "academic" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-indigo-600" />
              Lecture Watch Analytics
            </h2>
            <div className="grid grid-cols-3 gap-2 mb-3 text-xs">
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Total Watch Time</div>
                <div className="font-bold text-slate-900">
                  {formatDuration(data.lectureAnalytics.totalWatchSec)}
                </div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Lectures Watched</div>
                <div className="font-bold text-slate-900">{data.lectureAnalytics.lecturesStarted}</div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Completed</div>
                <div className="font-bold text-slate-900">{data.lectureAnalytics.lecturesCompleted}</div>
              </div>
            </div>
            {data.lectureAnalytics.recentWatches.length === 0 ? (
              <p className="text-xs text-slate-400">No lecture watch records in this period.</p>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {data.lectureAnalytics.recentWatches.map((w) => (
                  <div key={w.id} className="p-2 rounded border border-slate-100 text-xs flex justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">{w.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {w.subject} · {w.chapter}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-semibold text-indigo-700">{formatDuration(w.watchedSec)}</div>
                      <div className="text-[10px] text-slate-400">{formatIST(w.lastWatchedAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-1.5">
              <Target className="w-4 h-4 text-emerald-600" />
              Question Practice (Separated from Atomic Guru)
            </h2>
            <div className="grid grid-cols-3 gap-2 mb-3 text-xs">
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Attempted</div>
                <div className="font-bold text-slate-900">{data.questionPractice.questionsAttempted}</div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Accuracy</div>
                <div className="font-bold text-emerald-700">
                  {data.questionPractice.accuracyPercent !== null
                    ? `${data.questionPractice.accuracyPercent}%`
                    : "—"}
                </div>
              </div>
              <div className="p-2 rounded bg-slate-50">
                <div className="text-[10px] text-slate-400">Practice Time</div>
                <div className="font-bold text-slate-900">
                  {formatDuration(data.questionPractice.totalPracticeSec)}
                </div>
              </div>
            </div>
            {data.questionPractice.subjectBreakdown.length > 0 && (
              <div className="space-y-1.5">
                {data.questionPractice.subjectBreakdown.map((s) => (
                  <div key={s.subject} className="flex items-center justify-between text-xs p-2 rounded bg-slate-50">
                    <span className="font-semibold text-slate-700">{s.subject}</span>
                    <span className="text-slate-600">
                      {s.correct}/{s.attempted} correct ({s.accuracy}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "tests" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-blue-600" />
              Test Performance
            </h2>
            <div className="text-xs text-slate-500 flex items-center gap-3">
              <span>Best: {data.base.tests.bestScore ?? "—"}</span>
              <span>Avg Score: {data.base.tests.averageScore ?? "—"}</span>
              <span className="inline-flex items-center gap-1 font-semibold text-blue-700">
                <Award className="w-3.5 h-3.5" />
                Percentile: {data.base.rank.overallPercentile ?? "—"}
              </span>
            </div>
          </div>
          {data.base.tests.recent.length === 0 ? (
            <p className="text-xs text-slate-400">No tests submitted yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 text-left">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Test ID</th>
                    <th className="px-3 py-2 font-semibold">Score</th>
                    <th className="px-3 py-2 font-semibold">Percentage</th>
                    <th className="px-3 py-2 font-semibold">Accuracy</th>
                    <th className="px-3 py-2 font-semibold">Submitted (IST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.base.tests.recent.map((t) => (
                    <tr key={t.testId}>
                      <td className="px-3 py-2 font-mono text-[11px]">{t.testId}</td>
                      <td className="px-3 py-2 font-semibold">{t.score}</td>
                      <td className="px-3 py-2">{t.percentage}%</td>
                      <td className="px-3 py-2 text-emerald-700 font-semibold">{t.accuracy}%</td>
                      <td className="px-3 py-2 text-slate-500">{formatIST(t.submittedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "doubts" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4 text-amber-600" />
              Doubt Analytics
            </h2>
            <span className="text-xs text-slate-500">
              Avg Resolution:{" "}
              {data.doubtAnalytics.avgResolutionMinutes !== null
                ? `${data.doubtAnalytics.avgResolutionMinutes} min`
                : "—"}
            </span>
          </div>
          {data.doubtAnalytics.recentDoubts.length === 0 ? (
            <p className="text-xs text-slate-400">No doubts submitted in this period.</p>
          ) : (
            <div className="space-y-2">
              {data.doubtAnalytics.recentDoubts.map((d) => (
                <div key={d.id} className="p-3 rounded-lg border border-slate-100 text-xs">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-slate-800">{d.subject}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        d.status === "RESOLVED"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <p className="text-slate-600 line-clamp-2">{d.body}</p>
                  <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-2">
                    <Clock className="w-3 h-3" />
                    Asked: {formatIST(d.createdAt)}
                    {d.resolvedAt && ` · Resolved: ${formatIST(d.resolvedAt)}`}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "guru" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-purple-600" />
              Atomic Guru AI Mentor Usage (Separate from Question Practice)
            </h2>
            <span className="text-xs text-slate-500">
              {data.atomicGuru.userQuestionsCount} prompts · Last active:{" "}
              {formatIST(data.atomicGuru.lastActiveAt)}
            </span>
          </div>
          {data.atomicGuru.recentPrompts.length === 0 ? (
            <p className="text-xs text-slate-400">No Atomic Guru prompts recorded in this period.</p>
          ) : (
            <div className="space-y-2">
              {data.atomicGuru.recentPrompts.map((p) => (
                <div key={p.id} className="p-2.5 rounded-lg bg-purple-50/40 border border-purple-100 text-xs">
                  <div className="text-slate-800 line-clamp-2">{p.content}</div>
                  <div className="text-[10px] text-slate-400 mt-1">{formatIST(p.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function KpiBox({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 px-3 py-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate">
        {label}
      </div>
      <div className="text-base font-bold text-slate-900 mt-0.5 truncate">{value}</div>
      <div className="text-[10px] text-slate-500 truncate">{sub}</div>
    </div>
  );
}
