"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Flame,
  Trophy,
  CalendarCheck2,
  Percent,
  Clock,
  ChevronLeft,
  ChevronRight,
  Smartphone,
  Video,
  HelpCircle,
  FileCheck2,
  ClipboardList,
  BookOpen,
  AlertCircle,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import type { DailyReportData } from "@/lib/attendance/daily-report";

interface CalendarDay {
  date: string;
  day: number;
  status: "PRESENT" | "ABSENT" | "EXCUSED" | "FUTURE";
  isToday: boolean;
  hasLearningActivity: boolean;
  activityCount: number;
  source: string | null;
}

interface AttendancePayload {
  todayIST: string;
  month: string;
  selectedDate: string;
  overview: {
    currentStreak: number;
    longestStreak: number;
    totalAttendanceDays: number;
    totalActiveDays: number;
    currentMonthAttendance: number;
    currentMonthEligibleDays: number;
    attendancePercentage: number;
    lastActiveDate: string | null;
    streakStartDate: string | null;
  };
  calendar: CalendarDay[];
  dailyReport: DailyReportData;
}

function formatTimeIST(iso: string | null) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

function formatDuration(seconds: number) {
  if (!seconds || seconds <= 0) return "0m";
  const mins = Math.floor(seconds / 60);
  const hrs = Math.floor(mins / 60);
  if (hrs > 0) return `${hrs}h ${mins % 60}m`;
  return `${Math.max(1, mins)}m`;
}

function shiftMonth(month: string, delta: number) {
  const [y = 2026, m = 1] = month.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(month: string) {
  const [y = 2026, m = 1] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function AttendanceDashboardClient({ initialData }: { initialData: AttendancePayload }) {
  const [data, setData] = useState<AttendancePayload>(initialData);
  const [month, setMonth] = useState<string>(initialData.month);
  const [selectedDate, setSelectedDate] = useState<string>(initialData.selectedDate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAttendance = useCallback(async (targetMonth: string, targetDate: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/student/attendance?month=${encodeURIComponent(targetMonth)}&date=${encodeURIComponent(targetDate)}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Failed to load attendance data");
      }
      setData(json.data);
    } catch (err: any) {
      setError(err?.message || "Could not load attendance");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (month !== data.month || selectedDate !== data.selectedDate) {
      fetchAttendance(month, selectedDate);
    }
  }, [month, selectedDate, data.month, data.selectedDate, fetchAttendance]);

  const { overview, calendar, dailyReport } = data;
  const firstDayWeekday = calendar[0] ? new Date(`${calendar[0].date}T00:00:00Z`).getUTCDay() : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-gradient-to-r from-blue-600 to-blue-700 rounded-2xl p-5 text-white shadow-sm">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-blue-100">
            Smart Attendance &amp; Streak Tracker
          </p>
          <h1 className="text-2xl font-black tracking-tight mt-0.5">My Attendance</h1>
          <p className="text-xs text-blue-100 mt-1">
            Daily attendance is automatically marked when you open Atomic Pathshala (IST • Asia/Kolkata).
          </p>
        </div>
        <div className="flex items-center gap-3 self-start sm:self-center bg-white/15 backdrop-blur-sm border border-white/20 rounded-xl px-4 py-2.5">
          <Flame className="w-6 h-6 text-amber-300 fill-amber-300" />
          <div>
            <div className="text-xl font-black leading-none">{overview.currentStreak} Days</div>
            <div className="text-[11px] text-blue-100 font-medium mt-0.5">Current Streak</div>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* A. ATTENDANCE OVERVIEW */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <OverviewCard
          icon={<Flame className="w-4 h-4 text-orange-500" />}
          label="Current Streak"
          value={`${overview.currentStreak}d`}
          accent="bg-orange-50 border-orange-100"
        />
        <OverviewCard
          icon={<Trophy className="w-4 h-4 text-blue-600" />}
          label="Longest Streak"
          value={`${overview.longestStreak}d`}
          accent="bg-blue-50 border-blue-100"
        />
        <OverviewCard
          icon={<CalendarCheck2 className="w-4 h-4 text-emerald-600" />}
          label="Total Present"
          value={`${overview.totalAttendanceDays}`}
          accent="bg-emerald-50 border-emerald-100"
        />
        <OverviewCard
          icon={<CheckCircle2 className="w-4 h-4 text-sky-600" />}
          label="This Month"
          value={`${overview.currentMonthAttendance}/${overview.currentMonthEligibleDays}`}
          accent="bg-sky-50 border-sky-100"
        />
        <OverviewCard
          icon={<Percent className="w-4 h-4 text-indigo-600" />}
          label="Attendance %"
          value={`${overview.attendancePercentage}%`}
          accent="bg-indigo-50 border-indigo-100"
        />
        <OverviewCard
          icon={<Clock className="w-4 h-4 text-slate-600" />}
          label="Last Active"
          value={overview.lastActiveDate || "—"}
          accent="bg-slate-50 border-slate-200"
        />
      </div>

      {/* Main Split: Calendar + Daily Report */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* B. MONTHLY ATTENDANCE CALENDAR */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-extrabold text-slate-900">
              {formatMonthLabel(month)}
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 hover:border-blue-200 text-slate-600 transition"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 hover:border-blue-200 text-slate-600 transition"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-400 mb-2">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: firstDayWeekday }).map((_, idx) => (
              <div key={`pad-${idx}`} />
            ))}
            {calendar.map((cell) => {
              const isSelected = cell.date === selectedDate;
              let style = "bg-slate-50 text-slate-400 border-slate-200";
              if (cell.status === "PRESENT") {
                style = "bg-blue-50 text-blue-800 border-blue-200 font-bold";
              } else if (cell.status === "ABSENT") {
                style = "bg-rose-50/60 text-rose-600 border-rose-100";
              } else if (cell.status === "FUTURE") {
                style = "bg-white text-slate-300 border-slate-100";
              }

              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => setSelectedDate(cell.date)}
                  className={`relative h-11 rounded-xl border text-xs flex flex-col items-center justify-center transition ${style} ${
                    isSelected ? "ring-2 ring-blue-600 ring-offset-1" : "hover:border-blue-400"
                  } ${cell.isToday ? "shadow-xs font-extrabold" : ""}`}
                >
                  <span>{cell.day}</span>
                  <div className="flex items-center gap-0.5 mt-0.5">
                    {cell.status === "PRESENT" && (
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600" title="Present" />
                    )}
                    {cell.hasLearningActivity && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Learning activity recorded" />
                    )}
                    {cell.isToday && (
                      <span className="text-[8px] font-black text-blue-700 leading-none">TODAY</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-3 text-[11px] text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600" /> Present
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Activity Recorded
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-400" /> Absent
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-200" /> Future
            </span>
          </div>
        </section>

        {/* C & D. DAILY SUMMARY + DAILY ACTIVITY REPORT */}
        <section className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Daily Activity Report
                </p>
                <h3 className="text-lg font-extrabold text-slate-900">{dailyReport.date}</h3>
              </div>
              <div className="flex items-center gap-2">
                {loading && <span className="text-xs text-blue-600 font-semibold">Updating...</span>}
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                    dailyReport.status === "PRESENT"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : dailyReport.status === "FUTURE"
                      ? "bg-slate-100 text-slate-500"
                      : "bg-rose-50 text-rose-700 border border-rose-200"
                  }`}
                >
                  {dailyReport.status === "PRESENT" ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5" />
                  )}
                  {dailyReport.status}
                </span>
              </div>
            </div>

            {/* D. DAILY SUMMARY */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 py-4 border-b border-slate-100">
              <SummaryPill label="Activities" value={dailyReport.summary.totalRecordedActivities} />
              <SummaryPill label="Questions" value={dailyReport.summary.totalQuestionsAttempted} />
              <SummaryPill label="Classes" value={dailyReport.summary.classesViewed} />
              <SummaryPill label="Tests" value={dailyReport.summary.testsSubmitted} />
              <SummaryPill label="DPPs" value={dailyReport.summary.dppsCompleted} />
            </div>

            {/* APP ACTIVITY */}
            <div className="pt-4 space-y-4">
              <div className="rounded-xl bg-blue-50/50 border border-blue-100 p-3.5">
                <div className="flex items-center gap-2 text-xs font-extrabold text-blue-900 uppercase tracking-wider mb-2">
                  <Smartphone className="w-4 h-4 text-blue-600" />
                  App Activity
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block">App Opened</span>
                    <span className="font-bold text-slate-900">
                      {dailyReport.appActivity.appOpened ? "Yes" : "No"}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">First Open</span>
                    <span className="font-bold text-slate-900">
                      {formatTimeIST(dailyReport.appActivity.firstAppOpenAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Last Activity</span>
                    <span className="font-bold text-slate-900">
                      {formatTimeIST(dailyReport.appActivity.lastActivityAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Sessions / Active</span>
                    <span className="font-bold text-slate-900">
                      {dailyReport.appActivity.sessionCount} ({formatDuration(dailyReport.appActivity.totalActiveSeconds)})
                    </span>
                  </div>
                </div>
              </div>

              {/* CLASSES */}
              <ActivitySection
                icon={<Video className="w-4 h-4 text-blue-600" />}
                title={`Classes (${dailyReport.classes.length})`}
                emptyText="0 classes viewed on this date."
              >
                {dailyReport.classes.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 text-xs py-2 border-b last:border-b-0 border-slate-100">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{c.title}</p>
                      <p className="text-slate-500 truncate">
                        {c.kind === "LIVE_CLASS" ? "Live Class" : "Recorded"}
                        {c.subject ? ` • ${c.subject}` : ""}
                        {c.teacherName ? ` • ${c.teacherName}` : ""}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-bold text-blue-700">{formatDuration(c.durationSeconds)}</span>
                      {c.progressPercent !== null && (
                        <span className="block text-[10px] text-slate-500">{Math.round(c.progressPercent)}%</span>
                      )}
                    </div>
                  </div>
                ))}
              </ActivitySection>

              {/* QUESTION PRACTICE */}
              <ActivitySection
                icon={<HelpCircle className="w-4 h-4 text-emerald-600" />}
                title={`Question Practice (${dailyReport.questionPractice.length})`}
                emptyText="0 question practice sessions recorded on this date."
              >
                {dailyReport.questionPractice.map((q) => (
                  <div key={q.id} className="flex items-center justify-between gap-2 text-xs py-2 border-b last:border-b-0 border-slate-100">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{q.title}</p>
                      <p className="text-slate-500 truncate">
                        {[q.subject, q.chapter, q.topic].filter(Boolean).join(" • ") || "Practice"}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-bold text-slate-900">{q.questionsAttempted} Qs</span>
                      <span className="block text-[10px] text-emerald-600">
                        {q.correctAnswers}✓ / {q.incorrectAnswers}✗
                      </span>
                    </div>
                  </div>
                ))}
              </ActivitySection>

              {/* TESTS */}
              <ActivitySection
                icon={<ClipboardList className="w-4 h-4 text-indigo-600" />}
                title={`Tests (${dailyReport.tests.length})`}
                emptyText="0 tests recorded on this date."
              >
                {dailyReport.tests.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 text-xs py-2 border-b last:border-b-0 border-slate-100">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{t.title}</p>
                      <p className="text-slate-500">{t.action} • {formatTimeIST(t.occurredAt)}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-bold text-indigo-700">
                        {t.score !== null ? `${t.score}${t.maxScore ? `/${t.maxScore}` : ""}` : "—"}
                      </span>
                    </div>
                  </div>
                ))}
              </ActivitySection>

              {/* DPP */}
              <ActivitySection
                icon={<FileCheck2 className="w-4 h-4 text-sky-600" />}
                title={`DPP (${dailyReport.dpps.length})`}
                emptyText="0 DPPs recorded on this date."
              >
                {dailyReport.dpps.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 text-xs py-2 border-b last:border-b-0 border-slate-100">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{d.title}</p>
                      <p className="text-slate-500">{d.action} • {d.questionsAttempted} Qs</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-bold text-sky-700">
                        {d.isCompleted ? "Completed" : "In Progress"}
                      </span>
                    </div>
                  </div>
                ))}
              </ActivitySection>

              {/* OTHER ACTIVITIES */}
              <ActivitySection
                icon={<BookOpen className="w-4 h-4 text-slate-600" />}
                title={`Other Activities (${dailyReport.otherActivities.length})`}
                emptyText="0 notes, PYQs, doubts, or assignments recorded on this date."
              >
                {dailyReport.otherActivities.map((o) => (
                  <div key={o.id} className="flex items-center justify-between gap-2 text-xs py-2 border-b last:border-b-0 border-slate-100">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{o.title}</p>
                      <p className="text-slate-500">{o.category} • {o.action}</p>
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0">{formatTimeIST(o.occurredAt)}</span>
                  </div>
                ))}
              </ActivitySection>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function OverviewCard({
  icon,
  label,
  value,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  accent: string;
}) {
  return (
    <div className={`rounded-2xl border p-3.5 ${accent}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="text-lg font-black text-slate-900 mt-1 truncate">{value}</div>
    </div>
  );
}

function SummaryPill({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-center">
      <div className="text-base font-black text-slate-900">{value}</div>
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
    </div>
  );
}

function ActivitySection({
  icon,
  title,
  emptyText,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  emptyText: string;
  children: React.ReactNode[];
}) {
  return (
    <div className="rounded-xl border border-slate-200/80 p-3.5">
      <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 uppercase tracking-wider mb-2">
        {icon}
        <span>{title}</span>
      </div>
      {children.length === 0 ? (
        <p className="text-xs text-slate-400">{emptyText}</p>
      ) : (
        <div>{children}</div>
      )}
    </div>
  );
}
