"use client";

import { useCallback, useEffect, useState } from "react";
import { Phone, MessageCircle, RefreshCw, MousePointerClick } from "lucide-react";

/**
 * Phase 6 — "Clicked a link" CRM view. Lists students whose tracked link was
 * opened, with Call + WhatsApp buttons. We say "link sent to X was opened", not
 * "X clicked", because a forwarded link can be tapped by someone else.
 */

interface ClickRow {
  recipientId: string;
  name: string | null;
  phone: string;
  clickCount: number;
  firstClickAt: string | null;
  lastClickAt: string | null;
  campaignId: string | null;
  campaignName: string | null;
  leadId: string | null;
  studentClass: string | null;
  leadStatus: string | null;
  leadPriority: string | null;
  counsellor: string | null;
}

function fmt(ts: string | null): string {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  } catch {
    return "—";
  }
}

function waLink(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const e164 = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${e164}`;
}

export function LinkClicksView() {
  const [range, setRange] = useState<"today" | "7d" | "all">("7d");
  const [rows, setRows] = useState<ClickRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/team/whatsapp/crm-clicks?range=${range}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data?.success) {
        setRows(data.data.rows || []);
      } else {
        setError(data?.error?.message || "Could not load clicks");
      }
    } catch {
      setError("Could not load clicks");
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <MousePointerClick className="w-4 h-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Clicked a link</h3>
          <span className="text-xs text-slate-500">({rows.length})</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
            {(["today", "7d", "all"] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                  range === r
                    ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                {r === "today" ? "Today" : r === "7d" ? "7 days" : "All"}
              </button>
            ))}
          </div>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/30 rounded-lg px-3 py-2">{error}</div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="text-left font-semibold px-3 py-2">Student</th>
              <th className="text-left font-semibold px-3 py-2">Class</th>
              <th className="text-left font-semibold px-3 py-2">Campaign</th>
              <th className="text-left font-semibold px-3 py-2">Opened</th>
              <th className="text-left font-semibold px-3 py-2">Counsellor</th>
              <th className="text-right font-semibold px-3 py-2">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && !loading && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-400 text-xs">
                  No link opens yet in this period.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.recipientId} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                <td className="px-3 py-2">
                  <div className="font-medium text-slate-900 dark:text-white">{r.name || "—"}</div>
                  <div className="text-xs text-slate-500">{r.phone}</div>
                </td>
                <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.studentClass || "—"}</td>
                <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.campaignName || "—"}</td>
                <td className="px-3 py-2 text-xs text-slate-500">
                  {fmt(r.lastClickAt)}
                  {r.clickCount > 1 && <span className="ml-1 text-slate-400">×{r.clickCount}</span>}
                </td>
                <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.counsellor || "—"}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center justify-end gap-1.5">
                    <a
                      href={`tel:${r.phone}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100"
                    >
                      <Phone className="w-3 h-3" /> Call
                    </a>
                    <a
                      href={waLink(r.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
                    >
                      <MessageCircle className="w-3 h-3" /> WhatsApp
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-400">
        A forwarded link can be opened by someone else, so this shows the link we sent to each student, not proof that they personally tapped it.
      </p>
    </div>
  );
}
