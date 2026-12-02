"use client";

import React, { useEffect, useState } from "react";
import type { StaffAnalyticsOverview } from "@/lib/analytics/staff-analytics";
import type { DateRangePreset } from "@/lib/analytics/ist-dates";

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return "0m";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}

export function StaffIntelligencePanel() {
  const [range, setRange] = useState<DateRangePreset>("last_30_days");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [data, setData] = useState<StaffAnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(
      `/api/admin/analytics/staff?range=${encodeURIComponent(range)}&role=${encodeURIComponent(roleFilter)}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json) setData(json);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, roleFilter]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 mb-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Role-Based Staff Performance &amp; Live Presence
          </h3>
          <p className="text-xs text-slate-500">
            Real session active time, login frequency, and role-specific output metrics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="text-xs border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 bg-white dark:bg-slate-800"
          >
            <option value="ALL">All Staff Roles</option>
            <option value="ADMIN">Admin</option>
            <option value="SUPER_ADMIN">Super Admin</option>
            <option value="COORDINATOR">Coordinator</option>
            <option value="DOUBT_EXPERT">Doubt Expert</option>
            <option value="CONTENT_CREATOR">Content Creator</option>
            <option value="STAFF">Staff</option>
          </select>

          <select
            value={range}
            onChange={(e) => setRange(e.target.value as DateRangePreset)}
            className="text-xs border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 bg-white dark:bg-slate-800"
          >
            <option value="today">Today (IST)</option>
            <option value="last_7_days">Last 7 Days</option>
            <option value="last_30_days">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="all_time">All Time</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="text-xs text-slate-400 py-4">Loading staff telemetry...</div>
      ) : !data || data.members.length === 0 ? (
        <div className="text-xs text-slate-400 py-4">No staff members matched the filter.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Total Staff</div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {data.totalStaff}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
              <div className="text-[10px] text-emerald-700 uppercase font-semibold">Online Now</div>
              <div className="text-base font-bold text-emerald-800 dark:text-emerald-300 mt-0.5">
                {data.onlineNow}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Total Active Time</div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {formatDuration(data.totalActiveSec)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Recorded Actions</div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {data.totalActions}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 text-left">
                <tr>
                  <th className="px-3 py-2 font-semibold">Staff Member</th>
                  <th className="px-3 py-2 font-semibold">Role</th>
                  <th className="px-3 py-2 font-semibold">Presence</th>
                  <th className="px-3 py-2 font-semibold">Logins</th>
                  <th className="px-3 py-2 font-semibold">Active Time</th>
                  <th className="px-3 py-2 font-semibold">Role KPIs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.members.map((m) => (
                  <tr key={m.userId}>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{m.name}</div>
                      <div className="text-[10px] text-slate-400">{m.email}</div>
                    </td>
                    <td className="px-3 py-2">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                        {m.role}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {m.isOnlineNow ? (
                        <span className="text-emerald-700 font-semibold">● Online</span>
                      ) : (
                        <span className="text-slate-400">Offline</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-semibold">{m.loginCount}</td>
                    <td className="px-3 py-2 font-semibold">{formatDuration(m.totalActiveSec)}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {m.roleMetrics.map((rm) => (
                          <span
                            key={rm.label}
                            className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-semibold"
                          >
                            {rm.label}: {rm.value}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
