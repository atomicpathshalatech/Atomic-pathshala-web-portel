"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  DEFAULT_SCREEN_PROTECTION_POLICY,
  SCREEN_PROTECTION_SECTIONS,
  type ScreenProtectionPolicy,
  type ScreenProtectionSectionKey,
} from "@/lib/security/screen-protection";

type DeviceSession = {
  id: string;
  deviceType: string;
  browser: string | null;
  os: string | null;
  ipAddress: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  createdAt: string;
};

type LookupUser = { id: string; name: string; email: string };

export function SecurityCenter({
  initialPolicy,
  initialScreenProtection = DEFAULT_SCREEN_PROTECTION_POLICY,
}: {
  initialPolicy: string;
  initialScreenProtection?: ScreenProtectionPolicy;
}) {
  const [policy, setPolicy] = useState(initialPolicy);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [screenProtection, setScreenProtection] = useState<ScreenProtectionPolicy>(initialScreenProtection);
  const [savingSection, setSavingSection] = useState<ScreenProtectionSectionKey | null>(null);

  const [email, setEmail] = useState("");
  const [searching, setSearching] = useState(false);
  const [lookupUser, setLookupUser] = useState<LookupUser | null>(null);
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  async function savePolicy(next: string) {
    setSavingPolicy(true);
    try {
      const res = await fetch("/api/team/security/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy: next }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) {
        toast.error(body.error ?? "Could not update the policy.");
        return;
      }
      setPolicy(next);
      toast.success("Session policy updated.");
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setSavingPolicy(false);
    }
  }

  async function toggleScreenProtection(key: ScreenProtectionSectionKey) {
    const nextValue = !screenProtection[key];
    setSavingSection(key);
    try {
      const res = await fetch("/api/team/security/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ screenProtection: { [key]: nextValue } }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) {
        toast.error(body.error ?? "Could not update screen protection setting.");
        return;
      }
      if (body.data?.screenProtection) {
        setScreenProtection(body.data.screenProtection);
      } else {
        setScreenProtection((prev) => ({ ...prev, [key]: nextValue }));
      }
      toast.success(`Screen protection ${nextValue ? "enabled" : "disabled"} for this section.`);
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setSavingSection(null);
    }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setSearching(true);
    setSearchError(null);
    setLookupUser(null);
    setSessions([]);
    try {
      const res = await fetch(`/api/team/security/sessions?email=${encodeURIComponent(email.trim())}`);
      const body = await res.json();
      if (!res.ok || !body.success) {
        setSearchError(body.error ?? "No sessions found.");
        return;
      }
      setLookupUser(body.data.user);
      setSessions(body.data.sessions);
    } catch {
      setSearchError("Something went wrong. Please try again.");
    } finally {
      setSearching(false);
    }
  }

  async function revoke(id: string) {
    setRevokingId(id);
    try {
      const res = await fetch(`/api/team/security/sessions/${id}`, { method: "DELETE" });
      const body = await res.json();
      if (!res.ok || !body.success) {
        toast.error(body.error ?? "Could not revoke that session.");
        return;
      }
      setSessions((prev) =>
        prev.map((s) => (s.id === id ? { ...s, revokedAt: new Date().toISOString() } : s))
      );
      toast.success("Session revoked.");
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="space-y-stack-lg max-w-4xl">
      <div className="glass-card p-stack-lg rounded-xl space-y-stack-md">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary">Session Policy</h2>
          <p className="text-on-surface-variant font-body-md mt-1">
            Controls what happens when a user logs in on a second device.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={savingPolicy}
            onClick={() => savePolicy("SINGLE_SESSION")}
            className={`flex-1 text-left rounded-xl border p-4 transition-colors disabled:opacity-60 ${
              policy === "SINGLE_SESSION"
                ? "border-primary bg-primary-container/15"
                : "border-outline-variant hover:bg-surface-container-lowest"
            }`}
          >
            <p className="font-label-md text-on-surface">Single Session</p>
            <p className="text-label-sm text-on-surface-variant mt-0.5">
              Logging in on a new device signs the account out everywhere else automatically.
            </p>
          </button>
          <button
            type="button"
            disabled={savingPolicy}
            onClick={() => savePolicy("MULTI_SESSION")}
            className={`flex-1 text-left rounded-xl border p-4 transition-colors disabled:opacity-60 ${
              policy === "MULTI_SESSION"
                ? "border-primary bg-primary-container/15"
                : "border-outline-variant hover:bg-surface-container-lowest"
            }`}
          >
            <p className="font-label-md text-on-surface">Multiple Sessions</p>
            <p className="text-label-sm text-on-surface-variant mt-0.5">
              Accounts can stay signed in on more than one device at a time.
            </p>
          </button>
        </div>
      </div>

      <div className="glass-card p-stack-lg rounded-xl space-y-stack-md">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary">
            Android Screenshot &amp; Screen Recording Protection
          </h2>
          <p className="text-on-surface-variant font-body-md mt-1">
            Independently enable or disable Android <code className="text-xs font-mono">FLAG_SECURE</code> protection per app section.
            When enabled, supported Android devices block system screenshots and black out system screen recordings while viewing that section.
          </p>
        </div>

        <div className="divide-y divide-outline-variant/20 rounded-xl border border-outline-variant/40 overflow-hidden">
          {SCREEN_PROTECTION_SECTIONS.map((section) => {
            const enabled = screenProtection[section.key];
            const isSaving = savingSection === section.key;
            return (
              <div
                key={section.key}
                className="flex items-center justify-between gap-4 px-4 py-3.5 bg-surface-container-lowest/60"
              >
                <div className="min-w-0">
                  <p className="font-label-md text-on-surface">{section.label}</p>
                  <p className="text-label-sm text-on-surface-variant mt-0.5">{section.description}</p>
                  <p className="text-[11px] font-mono text-on-surface-variant/75 mt-0.5 truncate">
                    {section.routesSummary}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Toggle screenshot protection for ${section.label}`}
                  disabled={savingSection !== null}
                  onClick={() => toggleScreenProtection(section.key)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out disabled:opacity-60 ${
                    enabled ? "bg-primary" : "bg-outline-variant/60"
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      enabled ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        <p className="text-[11px] text-on-surface-variant/80 leading-relaxed">
          Platform note: Android <code className="font-mono">FLAG_SECURE</code> restricts OS-level screenshots and screen capture on standard Android devices,
          but cannot prevent external camera recording, rooted/modified OS bypasses, or capture in desktop/mobile web browsers.
        </p>
      </div>

      <div className="glass-card p-stack-lg rounded-xl space-y-stack-md">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary">Device Sessions Lookup</h2>
          <p className="text-on-surface-variant font-body-md mt-1">
            Search a user by email to view and revoke their active sessions.
          </p>
        </div>
        <form onSubmit={search} className="flex gap-3">
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            placeholder="student@example.com"
            className="flex-1 rounded-lg border border-outline-variant bg-surface-container-lowest py-2 px-3 text-body-md outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
          <button
            type="submit"
            disabled={searching || !email.trim()}
            className="px-5 py-2 bg-primary text-on-primary rounded-lg font-label-md disabled:opacity-60"
          >
            {searching ? "Searching..." : "Search"}
          </button>
        </form>

        {searchError && <p className="text-label-sm text-error">{searchError}</p>}

        {lookupUser && (
          <div className="space-y-3">
            <p className="text-label-md text-on-surface">
              {lookupUser.name} <span className="text-on-surface-variant">({lookupUser.email})</span>
            </p>
            {sessions.length === 0 ? (
              <p className="text-label-sm text-on-surface-variant">No device sessions recorded yet.</p>
            ) : (
              <div className="glass-card rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-container-low border-b border-outline-variant/30">
                    <tr>
                      <th className="px-4 py-3 font-label-sm text-on-surface-variant">Device</th>
                      <th className="px-4 py-3 font-label-sm text-on-surface-variant">IP</th>
                      <th className="px-4 py-3 font-label-sm text-on-surface-variant">Status</th>
                      <th className="px-4 py-3 font-label-sm text-on-surface-variant">Signed In</th>
                      <th className="px-4 py-3 font-label-sm text-on-surface-variant text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-3 text-label-sm">
                          {s.browser ?? "Unknown"} · {s.os ?? "Unknown"} · {s.deviceType}
                        </td>
                        <td className="px-4 py-3 text-label-sm text-on-surface-variant">{s.ipAddress ?? "—"}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              s.revokedAt
                                ? "bg-surface-container text-on-surface-variant"
                                : "bg-tertiary-container text-on-tertiary-container"
                            }`}
                          >
                            {s.revokedAt ? s.revokedReason ?? "Revoked" : "Active"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-label-sm text-on-surface-variant">
                          {new Date(s.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {!s.revokedAt && (
                            <button
                              type="button"
                              onClick={() => revoke(s.id)}
                              disabled={revokingId === s.id}
                              className="text-label-sm text-error hover:opacity-80 disabled:opacity-50"
                            >
                              {revokingId === s.id ? "Revoking..." : "Revoke"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
