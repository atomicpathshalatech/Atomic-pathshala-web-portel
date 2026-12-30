"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Users,
  CheckCircle2,
  XCircle,
  Activity,
  Flame,
  AlertTriangle,
  Database,
  Search,
  ChevronLeft,
  ChevronRight,
  Edit3,
  History,
  X,
} from "lucide-react";
import type { DailyReportData } from "@/lib/attendance/daily-report";

/** Exact IST date + time for a stored timestamp, or an em dash if never. */
function fmtDateTimeIST(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

interface AdminOverview {
  totalRegisteredStudents: number;
  presentToday: number;
  absentToday: number;
  activeStudentsToday: number;
  studentsWithBrokenStreaks: number;
  studentsWithActiveStreaks: number;
  totalAttendanceRecords: number;
}

interface StudentRow {
  id: string;
  studentIdCode: string;
  enrollmentNumber: string;
  name: string;
  email: string;
  targetExam: string;
  currentStreakDays: number;
  longestStreakDays: number;
  totalPresentDays: number;
  totalActiveDays: number;
  lastAttendanceDate: string | null;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  dateStatus: string;
  dateHasLearningActivity: boolean;
  dateActivityCount: number;
  dateSessionCount: number;
}

interface StudentDetailData {
  student: {
    id: string;
    studentIdCode: string;
    enrollmentNumber: string;
    name: string;
    email: string;
    targetExam: string;
    currentStreakDays: number;
    longestStreakDays: number;
    totalPresentDays: number;
    totalActiveDays: number;
    lastAttendanceDate: string | null;
    streakStartDate: string | null;
    lastLoginAt: string | null;
    lastActiveAt: string | null;
    location: {
      latitude: number;
      longitude: number;
      accuracyM: number | null;
      capturedAt: string | null;
    } | null;
  };
  month: string;
  selectedDate: string;
  monthAttendances: Array<{
    date: string;
    status: string;
    source: string;
    hasLearningActivity: boolean;
    activityCount: number;
    sessionCount: number;
  }>;
  dailyReport: DailyReportData;
  corrections: Array<{
    id: string;
    attendanceDate: string;
    previousStatus: string | null;
    newStatus: string;
    actorType: string;
    adminId: string | null;
    reason: string;
    previousStreak: number | null;
    newStreak: number | null;
    createdAt: string;
  }>;
}

export function AdminAttendanceDashboard({ initialTodayIST }: { initialTodayIST: string }) {
  const [date, setDate] = useState(initialTodayIST);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState<"streak" | "recent" | "inactive">("streak");
  const [page, setPage] = useState(1);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected student drawer
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [detailDate, setDetailDate] = useState(initialTodayIST);
  const [detail, setDetail] = useState<StudentDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Correction form
  const [corrStatus, setCorrStatus] = useState<"PRESENT" | "ABSENT" | "EXCUSED">("PRESENT");
  const [corrReason, setCorrReason] = useState("");
  const [corrSaving, setCorrSaving] = useState(false);
  const [corrMsg, setCorrMsg] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        date,
        status: statusFilter,
        sort: sortBy,
        page: String(page),
        limit: "20",
      });
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/team/attendance?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || "Failed to load attendance");
      setOverview(json.data.overview);
      setStudents(json.data.students);
      setTotalPages(json.data.pagination.totalPages);
    } catch (err: any) {
      setError(err?.message || "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [date, statusFilter, sortBy, page, search]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const loadStudentDetail = useCallback(async (studentId: string, targetDate: string) => {
    setDetailLoading(true);
    setCorrMsg(null);
    try {
      const month = targetDate.slice(0, 7);
      const res = await fetch(
        `/api/team/attendance/${studentId}?month=${month}&date=${targetDate}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || "Failed to load student detail");
      setDetail(json.data);
    } catch (err: any) {
      setCorrMsg(err?.message || "Error loading student details");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedStudentId) {
      loadStudentDetail(selectedStudentId, detailDate);
    }
  }, [selectedStudentId, detailDate, loadStudentDetail]);

  const handleCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || !corrReason.trim()) return;
    setCorrSaving(true);
    setCorrMsg(null);
    try {
      const res = await fetch(`/api/team/attendance/${selectedStudentId}/correct`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendanceDate: detailDate,
          newStatus: corrStatus,
          reason: corrReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || "Correction failed");
      setCorrReason("");
      setCorrMsg("Attendance corrected & streak recalculated.");
      await Promise.all([loadStudentDetail(selectedStudentId, detailDate), loadList()]);
    } catch (err: any) {
      setCorrMsg(err?.message || "Correction failed");
    } finally {
      setCorrSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Student Attendance &amp; Streaks</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Monitor daily attendance, learning activity, broken streaks, and audited corrections (IST).
          </p>
        </div>
      </div>

      {/* Overview Cards */}
      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          <StatCard icon={<Users className="w-4 h-4 text-blue-600" />} label="Registered" value={overview.totalRegisteredStudents} />
          <StatCard icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />} label="Present (Date)" value={overview.presentToday} />
          <StatCard icon={<XCircle className="w-4 h-4 text-rose-500" />} label="Absent (Date)" value={overview.absentToday} />
          <StatCard icon={<Activity className="w-4 h-4 text-sky-600" />} label="Active Learning" value={overview.activeStudentsToday} />
          <StatCard icon={<Flame className="w-4 h-4 text-orange-500" />} label="Active Streaks" value={overview.studentsWithActiveStreaks} />
          <StatCard icon={<AlertTriangle className="w-4 h-4 text-amber-600" />} label="Broken Streaks" value={overview.studentsWithBrokenStreaks} />
          <StatCard icon={<Database className="w-4 h-4 text-indigo-600" />} label="Total Records" value={overview.totalAttendanceRecords} />
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search by name, Student ID, or email..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setPage(1);
              setDate(e.target.value);
              setDetailDate(e.target.value);
            }}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200"
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
          >
            <option value="ALL">All Students</option>
            <option value="PRESENT">Present on Date</option>
            <option value="ABSENT">Absent on Date</option>
            <option value="BROKEN_STREAK">Broken Streaks</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => {
              setPage(1);
              setSortBy(e.target.value as "streak" | "recent" | "inactive");
            }}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
            title="Order the list"
          >
            <option value="streak">Sort: Streak</option>
            <option value="recent">Sort: Recently logged in</option>
            <option value="inactive">Sort: Longest inactive</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px]">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">Date Status</th>
                <th className="px-4 py-3">Current Streak</th>
                <th className="px-4 py-3">Longest Streak</th>
                <th className="px-4 py-3">Present Days</th>
                <th className="px-4 py-3">Last Present</th>
                <th className="px-4 py-3">Last Login</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Loading attendance records...
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    No matching students found.
                  </td>
                </tr>
              ) : (
                students.map((s) => (
                  <tr key={s.id} className="hover:bg-blue-50/30 transition">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{s.name}</div>
                      <div className="text-[11px] text-slate-400">{s.email}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{s.studentIdCode}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          s.dateStatus === "PRESENT"
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-rose-50 text-rose-600 border border-rose-200"
                        }`}
                      >
                        {s.dateStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold text-orange-600">{s.currentStreakDays}d</td>
                    <td className="px-4 py-3 font-bold text-blue-700">{s.longestStreakDays}d</td>
                    <td className="px-4 py-3 text-slate-700">{s.totalPresentDays}</td>
                    <td className="px-4 py-3 text-slate-500">{s.lastAttendanceDate || "—"}</td>
                    <td className="px-4 py-3 text-slate-600" title={s.lastActiveAt ? `Last active: ${fmtDateTimeIST(s.lastActiveAt)}` : undefined}>
                      {fmtDateTimeIST(s.lastLoginAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setDetailDate(date);
                          setSelectedStudentId(s.id);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold text-[11px] hover:bg-blue-700 transition"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Student Detail & Correction Modal/Drawer */}
      {selectedStudentId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto shadow-2xl p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-lg font-black text-slate-900">
                  {detail?.student.name || "Loading..."}
                </h2>
                <p className="text-xs text-slate-500 font-mono">
                  {detail?.student.studentIdCode} • {detail?.student.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading || !detail ? (
              <div className="py-12 text-center text-xs text-slate-400">Loading student timeline...</div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-xl bg-orange-50 border border-orange-100 p-3">
                    <span className="text-slate-500 block">Current Streak</span>
                    <span className="text-base font-black text-orange-700">{detail.student.currentStreakDays}d</span>
                  </div>
                  <div className="rounded-xl bg-blue-50 border border-blue-100 p-3">
                    <span className="text-slate-500 block">Longest Streak</span>
                    <span className="text-base font-black text-blue-700">{detail.student.longestStreakDays}d</span>
                  </div>
                  <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-3">
                    <span className="text-slate-500 block">Total Present</span>
                    <span className="text-base font-black text-emerald-700">{detail.student.totalPresentDays}</span>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-slate-500 block">Last Present</span>
                    <span className="text-base font-black text-slate-800">{detail.student.lastAttendanceDate || "—"}</span>
                  </div>
                </div>

                {/* Exact login / activity timestamps (IST) */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-3">
                    <span className="text-slate-500 block">Last Login</span>
                    <span className="text-sm font-black text-indigo-700">{fmtDateTimeIST(detail.student.lastLoginAt)}</span>
                  </div>
                  <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-3">
                    <span className="text-slate-500 block">Last Active (any action)</span>
                    <span className="text-sm font-black text-indigo-700">{fmtDateTimeIST(detail.student.lastActiveAt)}</span>
                  </div>
                </div>

                {detail.student.location && (
                  <div className="rounded-xl bg-teal-50 border border-teal-100 p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="text-slate-500 block">Last Known Location (consented)</span>
                      <span className="text-sm font-black text-teal-800">
                        {detail.student.location.latitude.toFixed(5)}, {detail.student.location.longitude.toFixed(5)}
                        {detail.student.location.accuracyM != null ? ` · ±${Math.round(detail.student.location.accuracyM)}m` : ""}
                      </span>
                      <span className="text-[10px] text-slate-500 block">{fmtDateTimeIST(detail.student.location.capturedAt)}</span>
                    </div>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${detail.student.location.latitude},${detail.student.location.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 px-2.5 py-1 rounded-lg bg-teal-600 text-white font-bold hover:bg-teal-700 transition"
                    >
                      Map
                    </a>
                  </div>
                )}

                {/* Date Selector & Daily Summary */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                      Daily Activity ({detailDate})
                    </span>
                    <input
                      type="date"
                      value={detailDate}
                      onChange={(e) => setDetailDate(e.target.value)}
                      className="px-2.5 py-1 text-xs rounded-lg border border-slate-200"
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                    <div className="bg-slate-50 rounded-lg p-2">
                      <div className="font-black text-slate-900">{detail.dailyReport.status}</div>
                      <div className="text-[10px] text-slate-500">Status</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-2">
                      <div className="font-black text-slate-900">{detail.dailyReport.summary.classesViewed}</div>
                      <div className="text-[10px] text-slate-500">Classes</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-2">
                      <div className="font-black text-slate-900">{detail.dailyReport.summary.totalQuestionsAttempted}</div>
                      <div className="text-[10px] text-slate-500">Questions</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-2">
                      <div className="font-black text-slate-900">{detail.dailyReport.summary.testsSubmitted}</div>
                      <div className="text-[10px] text-slate-500">Tests</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-2">
                      <div className="font-black text-slate-900">{detail.dailyReport.summary.dppsCompleted}</div>
                      <div className="text-[10px] text-slate-500">DPPs</div>
                    </div>
                  </div>
                </div>

                {/* Audited Attendance Correction Form */}
                <form onSubmit={handleCorrection} className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-blue-900 uppercase tracking-wider">
                    <Edit3 className="w-4 h-4 text-blue-600" />
                    Audited Attendance Correction ({detailDate})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={corrStatus}
                      onChange={(e) => setCorrStatus(e.target.value as any)}
                      className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="PRESENT">PRESENT</option>
                      <option value="ABSENT">ABSENT</option>
                      <option value="EXCUSED">EXCUSED</option>
                    </select>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={corrReason}
                      onChange={(e) => setCorrReason(e.target.value)}
                      placeholder="Mandatory audit reason..."
                      className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-600">
                      {corrMsg || "Manual corrections automatically recalculate streaks."}
                    </span>
                    <button
                      type="submit"
                      disabled={corrSaving || corrReason.trim().length < 3}
                      className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50"
                    >
                      {corrSaving ? "Saving..." : "Apply Correction"}
                    </button>
                  </div>
                </form>

                {/* Correction Audit History */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                    <History className="w-4 h-4 text-slate-600" />
                    Correction &amp; Recovery Audit History ({detail.corrections.length})
                  </div>
                  {detail.corrections.length === 0 ? (
                    <p className="text-xs text-slate-400">No corrections recorded for this student.</p>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {detail.corrections.map((c) => (
                        <div key={c.id} className="text-xs border-b last:border-b-0 border-slate-100 pb-2">
                          <div className="flex items-center justify-between font-bold text-slate-800">
                            <span>
                              {c.attendanceDate}: {c.previousStatus || "NONE"} → {c.newStatus}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">{c.actorType}</span>
                          </div>
                          <p className="text-slate-600 mt-0.5">{c.reason}</p>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            Streak: {c.previousStreak ?? "—"} → {c.newStreak ?? "—"}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="text-lg font-black text-slate-900 mt-1">{value}</div>
    </div>
  );
}
