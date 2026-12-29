"use client";

import { useCallback, useEffect, useState } from "react";

type State = {
  consent: boolean;
  lastCapturedAt: string | null;
};

/**
 * Student-facing opt-in for sharing precise (GPS) location. Nothing is captured
 * until the student turns this on AND the browser grants the geolocation
 * permission. Turning it off tells the server to stop and wipes the stored fix.
 */
export function LocationConsentCard() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/student/location", { cache: "no-store" });
      if (res.ok) {
        const j = await res.json();
        setState({ consent: Boolean(j.consent), lastCapturedAt: j.lastCapturedAt ?? null });
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const captureAndSave = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setMsg("This device does not support location sharing.");
      return false;
    }
    return new Promise<boolean>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            await fetch("/api/student/location", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                source: "SETTINGS",
              }),
            });
          } catch {
            /* ignore */
          }
          resolve(true);
        },
        () => {
          setMsg("Location permission was blocked in your browser. Allow it to share your location.");
          resolve(false);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
      );
    });
  }, []);

  const enable = useCallback(async () => {
    setBusy(true);
    setMsg(null);
    // Record consent first so the fix POST is accepted, then capture.
    await fetch("/api/student/location", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consent: true }),
    }).catch(() => {});
    const ok = await captureAndSave();
    if (!ok) {
      // Browser denied: roll the consent flag back so state is honest.
      await fetch("/api/student/location", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consent: false }),
      }).catch(() => {});
    } else {
      setMsg("Location sharing is on. Thank you!");
    }
    await refresh();
    setBusy(false);
  }, [captureAndSave, refresh]);

  const disable = useCallback(async () => {
    setBusy(true);
    setMsg(null);
    await fetch("/api/student/location", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consent: false }),
    }).catch(() => {});
    await refresh();
    setBusy(false);
  }, [refresh]);

  const on = state?.consent ?? false;

  return (
    <div className="glass-card rounded-2xl p-5 space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-headline-md text-headline-md text-on-surface flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">location_on</span>
            Share my location
          </h2>
          <p className="text-body-sm text-on-surface-variant mt-1">
            Optional. When on, Atomic Pathshala can see your approximate location to help with support and
            attendance. You can turn it off anytime, and we stop and delete the last location.
          </p>
        </div>
        <button
          type="button"
          onClick={on ? disable : enable}
          disabled={busy}
          aria-pressed={on}
          className={`relative shrink-0 w-12 h-7 rounded-full transition ${on ? "bg-primary" : "bg-outline-variant/50"} disabled:opacity-50`}
          title={on ? "Turn off location sharing" : "Turn on location sharing"}
        >
          <span
            className={`absolute top-0.5 ${on ? "left-6" : "left-0.5"} w-6 h-6 rounded-full bg-white shadow transition-all`}
          />
        </button>
      </div>

      {state?.lastCapturedAt && on && (
        <p className="text-body-sm text-on-surface-variant">
          Last location shared:{" "}
          {new Date(state.lastCapturedAt).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          })}
        </p>
      )}

      {msg && <p className="text-body-sm text-primary">{msg}</p>}
    </div>
  );
}
