"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Users, Activity, GraduationCap, BookOpen, Briefcase, Search, X, Download, RefreshCw } from "lucide-react";

export interface ActiveNowOverviewData {
  activeNow: number;
  todaysUniqueLogins: number;
  totalStudents: number;
  studentsActiveToday: number;
  teachersActiveToday: number;
  staffActiveToday: number;
  updatedAt: string;
}

interface ActiveUserRow {
  userId: string;
  studentId: string | null;
  teacherId: string | null;
  name: string;
  email: string;
  phone: string | null;
  photoUrl: string | null;
  role: string;
  roleLabel: string;
  group: string;
  startedAt: string;
  lastActiveAt: string;
  currentModule: string;
  device: string;
  activeSeconds: number;
}

interface TodayLoginUserRow {
  userId: string;
  studentId: string | null;
  teacherId: string | null;
  name: string;
  email: string;
  role: string;
  firstLoginAt: string;
  latestLoginAt: string;
  sessionCount: number;
  totalActiveSeconds: number;
  isOnline: boolean;
  device: string;
  sessions: Array<{ id: string; loginAt: string; logoutAt: string | null; device: string; activeSeconds: number }>;
}

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function fmtIstTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AdminActiveNowStrip({ initial }: { initial: ActiveNowOverviewData }) {
  const [overview, setOverview] = useState<ActiveNowOverviewData>(initial);
  const [drawer, setDrawer] = useState<"active" | "logins" | null>(null);

  // Active Now Drawer State
  const [roleGroup, setRoleGroup] = useState<"ALL" | "STUDENTS" | "TEACHERS" | "STAFF" | "ADMINS">("ALL");
  const [search, setSearch] = useState("");
  const [activeUsers, setActiveUsers] = useState<ActiveUserRow[]>([]);
  const [loadingDrawer, setLoadingDrawer] = useState(false);

  // Today's Logins Drawer State
  const [loginDate, setLoginDate] = useState(() =>
    new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  );
  const [loginUsers, setLoginUsers] = useState<TodayLoginUserRow[]>([]);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  const loadActiveNow = async (group = roleGroup, q = search) => {
    setLoadingDrawer(true);
    try {
      const res = await fetch(
        `/api/admin/analytics/active-now?role=${encodeURIComponent(group)}&q=${encodeURIComponent(q)}`
      );
      const json = await res.json();
      if (res.ok && json.success) {
        setOverview(json.data.overview);
        setActiveUsers(json.data.users || []);
      }
    } finally {
      setLoadingDrawer(false);
    }
  };

  const loadTodayLogins = async (d = loginDate) => {
    setLoadingDrawer(true);
    try {
      const res = await fetch(`/api/admin/analytics/today-logins?date=${encodeURIComponent(d)}`);
      const json = await res.json();
      if (res.ok && json.success) {
        setLoginUsers(json.data.users || []);
      }
    } finally {
      setLoadingDrawer(false);
    }
  };

  // Poll overview every 30s
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetch("/api/admin/analytics/active-now")
          .then((r) => r.json())
          .then((j) => {
            if (j.success && j.data?.overview) setOverview(j.data.overview);
          })
          .catch(() => {});
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (drawer === "active") void loadActiveNow(roleGroup, search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawer, roleGroup]);

  useEffect(() => {
    if (drawer === "logins") void loadTodayLogins(loginDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawer, loginDate]);

  const profileHref = (u: { studentId: string | null; userId: string }) =>
    u.studentId ? `/team/students/${u.studentId}` : `/team/users/${u.userId}`;

  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => setDrawer("active")}
          className="text-left rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-white dark:bg-slate-900 p-3 hover:border-emerald-500 transition shadow-2xs cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <span>Active Now</span>
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {overview.activeNow}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Click to view online users →</div>
        </button>

        <button
          type="button"
          onClick={() => setDrawer("logins")}
          className="text-left rounded-xl border border-blue-200 dark:border-blue-900/50 bg-white dark:bg-slate-900 p-3 hover:border-[#0050cb] transition shadow-2xs cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#0050cb]">
            <span>Today&apos;s Logins</span>
            <Activity className="w-3.5 h-3.5" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {overview.todaysUniqueLogins}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Distinct users (IST) →</div>
        </button>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Total Students</span>
            <Users className="w-3.5 h-3.5" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {overview.totalStudents.toLocaleString("en-IN")}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Registered accounts</div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Students Today</span>
            <GraduationCap className="w-3.5 h-3.5 text-blue-500" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {overview.studentsActiveToday}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Unique logins today</div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Teachers Today</span>
            <BookOpen className="w-3.5 h-3.5 text-purple-500" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {overview.teachersActiveToday}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Unique faculty logins</div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Staff Today</span>
            <Briefcase className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {overview.staffActiveToday}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Admins &amp; operations</div>
        </div>
      </div>

      {/* DRAWER MODAL */}
      {drawer && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex justify-end"
          onClick={() => setDrawer(null)}
        >
          <div
            className="w-full max-w-3xl bg-white dark:bg-slate-900 h-full overflow-y-auto p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {drawer === "active" ? "Currently Active Users (Last 2m Heartbeat)" : "Today's Unique Login History"}
                </h2>
                <p className="text-xs text-slate-500">
                  {drawer === "active"
                    ? `${activeUsers.length} online user(s) detected`
                    : `${loginUsers.length} distinct user(s) logged in on ${loginDate} (IST)`}
                </p>
              </div>
              <button type="button" onClick={() => setDrawer(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            {drawer === "active" ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1">
                    {(["ALL", "STUDENTS", "TEACHERS", "STAFF", "ADMINS"] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setRoleGroup(g)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                          roleGroup === g
                            ? "bg-[#0050cb] text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void loadActiveNow(roleGroup, search);
                        }}
                        placeholder="Search name, phone, subject..."
                        className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadActiveNow(roleGroup, search)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingDrawer ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {activeUsers.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">No users currently active matching filters.</div>
                  ) : (
                    activeUsers.map((u) => (
                      <Link
                        key={u.userId}
                        href={profileHref(u)}
                        className="flex items-center justify-between gap-3 p-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{u.name}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-[#0050cb] font-semibold">
                              {u.roleLabel}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {u.currentModule} • {u.device} • {u.phone || u.email}
                          </div>
                        </div>
                        <div className="text-right shrink-0 text-[11px]">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">{fmtDur(u.activeSeconds)}</div>
                          <div className="text-slate-400">Active {fmtIstTime(u.lastActiveAt)}</div>
                        </div>
                      </Link>
                    ))
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="date"
                    value={loginDate}
                    onChange={(e) => setLoginDate(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs"
                  />
                  <a
                    href={`/api/admin/analytics/today-logins?date=${encodeURIComponent(loginDate)}&format=csv`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0050cb] text-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" /> Export CSV
                  </a>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {loginUsers.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">No successful logins recorded on {loginDate}.</div>
                  ) : (
                    loginUsers.map((u) => (
                      <div key={u.userId} className="p-3 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`w-2 h-2 rounded-full ${u.isOnline ? "bg-emerald-500" : "bg-slate-300"}`} />
                              <Link href={profileHref(u)} className="text-xs font-bold text-[#0050cb] hover:underline truncate">
                                {u.name}
                              </Link>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                                {u.role}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              First: {fmtIstTime(u.firstLoginAt)} • Latest: {fmtIstTime(u.latestLoginAt)} • {u.device}
                            </div>
                          </div>
                          <div className="text-right shrink-0 text-[11px]">
                            <div className="font-semibold">{fmtDur(u.totalActiveSeconds)}</div>
                            <button
                              type="button"
                              onClick={() => setExpandedUserId((id) => (id === u.userId ? null : u.userId))}
                              className="text-[#0050cb] hover:underline"
                            >
                              {u.sessionCount} session{u.sessionCount > 1 ? "s" : ""}
                            </button>
                          </div>
                        </div>

                        {expandedUserId === u.userId && (
                          <div className="pl-4 border-l-2 border-slate-200 dark:border-slate-700 space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                            {u.sessions.map((s) => (
                              <div key={s.id} className="flex justify-between">
                                <span>
                                  {fmtIstTime(s.loginAt)} → {s.logoutAt ? fmtIstTime(s.logoutAt) : "Active/Expired"} ({s.device})
                                </span>
                                <span className="font-medium">{fmtDur(s.activeSeconds)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
