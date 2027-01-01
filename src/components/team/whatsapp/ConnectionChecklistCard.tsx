"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, CheckCircle2, XCircle, Info, Plug } from "lucide-react";

/**
 * Phase 8 — live connection checklist read from Meta. Each red item says what to
 * do. Secrets are masked and each shows whether it comes from Vercel (env) or the
 * database (point 18), so an old saved value can't silently win.
 */

interface ChecklistItem {
  key: string;
  label: string;
  ok: boolean | null;
  value: string | null;
  source?: "database" | "env" | null;
  hint: string | null;
}

interface Checklist {
  provider: string;
  configured: boolean;
  items: ChecklistItem[];
  generatedAt: string;
}

function StatusIcon({ ok }: { ok: boolean | null }) {
  if (ok === true) return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
  if (ok === false) return <XCircle className="w-4 h-4 text-rose-500 shrink-0" />;
  return <Info className="w-4 h-4 text-slate-400 shrink-0" />;
}

export function ConnectionChecklistCard() {
  const [data, setData] = useState<Checklist | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/team/whatsapp/connection", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json?.success) {
        setData(json.data);
      } else {
        setError(json?.error?.message || "Could not load connection status");
      }
    } catch {
      setError("Could not load connection status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Plug className="w-4 h-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Connection checklist</h3>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Check now
        </button>
      </div>

      {error && (
        <div className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/30 rounded-lg px-3 py-2 mb-3">{error}</div>
      )}

      {data && (
        <ul className="space-y-2.5">
          {data.items.map((item) => (
            <li key={item.key} className="flex items-start gap-2.5">
              <StatusIcon ok={item.ok} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
                  {item.value && <span className="text-xs text-slate-500">{item.value}</span>}
                  {item.source && (
                    <span
                      className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                        item.source === "database"
                          ? "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                          : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                      }`}
                    >
                      {item.source === "database" ? "from DB" : "from Vercel"}
                    </span>
                  )}
                </div>
                {item.hint && <p className="text-xs text-rose-600 dark:text-rose-400 mt-0.5">{item.hint}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {data && (
        <p className="text-[11px] text-slate-400 mt-3">
          Read live from Meta at {new Date(data.generatedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}. Tokens are always masked.
        </p>
      )}
    </div>
  );
}
