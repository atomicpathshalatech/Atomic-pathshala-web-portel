"use client";

import React, { useEffect, useState } from "react";

/**
 * Phase 2 — admin-editable per-message billing rate used only to SHOW an honest
 * cost estimate before Send. Stored in paise so there's no float rounding.
 * Reads/writes the WhatsApp settings singleton via the existing settings route.
 */
export function RateSettingsCard() {
  const [marketing, setMarketing] = useState<string>("");
  const [utility, setUtility] = useState<string>("");
  const [gst, setGst] = useState<string>("");
  const [dailyLimit, setDailyLimit] = useState<string>("");
  const [perSecond, setPerSecond] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/team/whatsapp/settings", { credentials: "include" });
        const json = await res.json();
        if (json?.success) {
          const s = json.data.settings;
          setMarketing(String((s.marketingRatePaise ?? 80) / 100));
          setUtility(String((s.utilityRatePaise ?? 15) / 100));
          setGst(String(s.gstPercent ?? 18));
          setDailyLimit(String(s.dailyMessageLimit ?? 1000));
          setPerSecond(String(s.perSecondLimit ?? 10));
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    const mPaise = Math.round(parseFloat(marketing || "0") * 100);
    const uPaise = Math.round(parseFloat(utility || "0") * 100);
    const g = Math.round(parseFloat(gst || "0"));
    const daily = Math.round(parseFloat(dailyLimit || "0"));
    const perSec = Math.round(parseFloat(perSecond || "0"));
    if (!Number.isFinite(mPaise) || !Number.isFinite(uPaise) || !Number.isFinite(g) || mPaise < 0 || uPaise < 0 || g < 0 || g > 100) {
      setMsg({ ok: false, text: "Enter valid non-negative amounts (GST 0–100)." });
      setSaving(false);
      return;
    }
    if (!Number.isFinite(daily) || daily < 0 || !Number.isFinite(perSec) || perSec < 1) {
      setMsg({ ok: false, text: "Daily limit ≥ 0 and per-second ≥ 1." });
      setSaving(false);
      return;
    }
    try {
      const res = await fetch("/api/team/whatsapp/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          marketingRatePaise: mPaise,
          utilityRatePaise: uPaise,
          gstPercent: g,
          dailyMessageLimit: daily,
          perSecondLimit: perSec,
        }),
      });
      const json = await res.json();
      setMsg(json?.success ? { ok: true, text: "Rate saved." } : { ok: false, text: json?.error || "Save failed" });
    } catch {
      setMsg({ ok: false, text: "Save failed" });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="text-sm text-slate-400">Loading rate…</div>;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Messaging rate (for cost estimate)</h3>
        <p className="text-xs text-slate-500">
          Used only to show an honest cost before Send. These are editable — not a number baked into the code.
        </p>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className="text-xs text-slate-600 dark:text-slate-400">
          Marketing ₹/msg
          <input
            type="number"
            step="0.01"
            min="0"
            value={marketing}
            onChange={(e) => setMarketing(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="text-xs text-slate-600 dark:text-slate-400">
          Utility ₹/msg
          <input
            type="number"
            step="0.01"
            min="0"
            value={utility}
            onChange={(e) => setUtility(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="text-xs text-slate-600 dark:text-slate-400">
          GST %
          <input
            type="number"
            step="1"
            min="0"
            max="100"
            value={gst}
            onChange={(e) => setGst(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          />
        </label>
      </div>

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
        <h4 className="text-xs font-semibold text-slate-900 dark:text-white">Delivery limits</h4>
        <p className="text-[11px] text-slate-500 mb-2">
          Stay under Meta&apos;s daily account cap and your number&apos;s per-second rate. Leftover messages wait for the next day.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-slate-600 dark:text-slate-400">
            Daily message limit
            <input
              type="number"
              step="1"
              min="0"
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-400">
            Messages / second
            <input
              type="number"
              step="1"
              min="1"
              value={perSecond}
              onChange={(e) => setPerSecond(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save settings"}
        </button>
        {msg && <span className={`text-xs ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
