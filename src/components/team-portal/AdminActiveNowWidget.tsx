"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Radio, RefreshCw, Users, Clock, ExternalLink, ChevronDown, ChevronUp } from "lucide-react";

interface ActiveUserItem {
  userId: string;
  name: string;
  email: string;
  photoUrl: string | null;
  roleName: string;
  roleLabel: string;
  isStudent: boolean;
  isTeacher: boolean;
  profileHref: string;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  currentPath: string | null;
  currentTitle: string | null;
  isOnline: boolean;
}

interface ActiveNowPayload {
  ok: boolean;
  serverTime: string;
  activeNowCount: number;
  loggedInTodayCount: number;
  users: ActiveUserItem[];
}

function formatISTTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatRelative(iso: string | null): string {
  if (!iso) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}

export function AdminActiveNowWidget() {
  const [data, setData] = useState<ActiveNowPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const [tab, setTab] = useState<"active" | "today">("active");
  const [roleFilter, setRoleFilter] = useState<"ALL" | "STAFF" | "STUDENT">("ALL");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/team/analytics/active-now", { cache: "no-store" });
      if (!res.ok) return;
      const json: ActiveNowPayload = await res.json();
      if (json.ok) setData(json);
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 30_000);
    return () => window.clearInterval(id);
  }, [load]);

  const users = (data?.users ?? []).filter((u) => {
    if (tab === "active" && !u.isOnline) return false;
    if (roleFilter === "STUDENT" && !u.isStudent) return false;
    if (roleFilter === "STAFF" && u.isStudent) return false;
    return true;
  });

  return (
    <section className="rounded-xl border border-emerald-200/80 bg-white shadow-xs overflow-hidden">
      {/* Compact Header / Tab Bar */}
      <div className="px-4 py-3 bg-gradient-to-r from-emerald-50/80 via-white to-slate-50/70 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2.5 text-left group"
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
          </span>
          <span className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            Active Now
            <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200 tabular-nums">
              {loading ? "…" : data?.activeNowCount ?? 0} online
            </span>
          </span>
          <span className="text-xs text-slate-500 hidden sm:inline">
            · {loading ? "…" : data?.loggedInTodayCount ?? 0} logged in today (IST)
          </span>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400 group-hover:text-slate-600" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-600" />
          )}
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => {
                setTab("active");
                setExpanded(true);
              }}
              className={`px-2.5 py-1 rounded-md transition flex items-center gap-1 ${
                tab === "active"
                  ? "bg-white text-emerald-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Radio className="w-3 h-3" />
              Active Now ({data?.activeNowCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("today");
                setExpanded(true);
              }}
              className={`px-2.5 py-1 rounded-md transition flex items-center gap-1 ${
                tab === "today"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Users className="w-3 h-3" />
              Logged In Today ({data?.loggedInTodayCount ?? 0})
            </button>
          </div>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as "ALL" | "STAFF" | "STUDENT")}
            aria-label="Filter active users by role"
            className="text-[11px] font-semibold rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-700"
          >
            <option value="ALL">All Roles</option>
            <option value="STAFF">Team &amp; Teachers</option>
            <option value="STUDENT">Students</option>
          </select>

          <button
            type="button"
            onClick={load}
            title="Refresh presence"
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Compact User List */}
      {expanded && (
        <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
          {loading ? (
            <div className="px-4 py-6 text-center text-xs text-slate-400">Loading live presence…</div>
          ) : users.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-400">
              {tab === "active"
                ? "No users active in the last 5 minutes."
                : "No users logged in today yet."}
            </div>
          ) : (
            users.map((u) => (
              <Link
                key={u.userId}
                href={u.profileHref}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/90 transition text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      u.isOnline ? "bg-emerald-500" : "bg-slate-300"
                    }`}
                    title={u.isOnline ? "Active within 5 min" : "Logged in earlier today"}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-slate-900 truncate">{u.name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                        {u.roleLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {u.currentTitle || u.currentPath || u.email}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0 text-right">
                  <div className="hidden sm:block">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">Last Login</p>
                    <p className="font-semibold text-slate-700 tabular-nums">
                      {formatISTTime(u.lastLoginAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center justify-end gap-0.5">
                      <Clock className="w-2.5 h-2.5" /> Active
                    </p>
                    <p className="font-semibold text-emerald-700 tabular-nums">
                      {formatRelative(u.lastActiveAt)}
                    </p>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </Link>
            ))
          )}
        </div>
      )}
    </section>
  );
}
