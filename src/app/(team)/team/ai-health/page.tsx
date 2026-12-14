"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

interface KeyRow {
  provider: string;
  fingerprint: string;
  status: string;
  lastHttpStatus?: number;
  lastProviderCode?: string;
  lastErrorMessage?: string;
  lastLatencyMs?: number;
  lastModel?: string;
  cooldownUntil?: number;
  successCount: number;
  failureCount: number;
}

interface ProviderGroup {
  provider: string;
  configuredCount: number;
  keys: KeyRow[];
}

export default function AiHealthPage() {
  const [providers, setProviders] = useState<ProviderGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/team/ai-health");
      const json = await res.json();
      if (res.ok && json.success) {
        setProviders(json.data.providers || []);
      }
    } catch {
      toast.error("Failed to load AI provider health");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const testConnection = async (provider?: string) => {
    setProbing(provider || "ALL");
    try {
      const res = await fetch("/api/team/ai-health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(provider ? { provider } : {}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Probe failed");
      setProbeResults(json.data.results || []);
      toast.success("Provider connection test completed");
      await load();
    } catch (e: any) {
      toast.error(e.message || "Connection test failed");
    } finally {
      setProbing(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900">AI Provider Health & Diagnostics</h1>
          <p className="text-xs text-slate-500">
            Per-key health, rate-limit cooldowns, and live low-cost connection probes (keys are masked).
          </p>
        </div>
        <button
          type="button"
          onClick={() => testConnection()}
          disabled={probing !== null}
          className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {probing === "ALL" ? "Testing all providers…" : "Test All Provider Connections"}
        </button>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500">
          Loading provider health…
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {providers.map((group) => (
            <div key={group.provider} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{group.provider}</h2>
                  <p className="text-[11px] text-slate-500">{group.configuredCount} key(s) configured</p>
                </div>
                <button
                  type="button"
                  onClick={() => testConnection(group.provider)}
                  disabled={probing !== null}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {probing === group.provider ? "Testing…" : "Test Provider"}
                </button>
              </div>
              {group.keys.length === 0 ? (
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-500">
                  No keys configured in environment.
                </div>
              ) : (
                <div className="space-y-2">
                  {group.keys.map((k) => (
                    <div key={k.fingerprint} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-800">{k.fingerprint}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            k.status === "HEALTHY"
                              ? "bg-emerald-100 text-emerald-800"
                              : k.status === "RATE_LIMITED"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {k.status}
                        </span>
                      </div>
                      {k.lastErrorMessage && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">{k.lastErrorMessage}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {probeResults.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-600">Latest Probe Results</h3>
          <pre className="max-h-80 overflow-auto rounded-lg bg-slate-950 p-3 text-[11px] text-slate-100">
            {JSON.stringify(probeResults, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
