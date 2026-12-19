"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { UserSquare2, Loader2, ArrowLeft, AlertCircle, Info, RefreshCw } from "lucide-react";

interface ProviderOpt {
  provider: string;
  label: string;
  configured: boolean;
  models: Array<{ id: string; label: string }>;
  aspectRatios: string[];
  durations: number[];
  supportsImageToVideo: boolean;
}
interface Clip {
  id: string;
  status: string;
  progress: number;
  videoUrl?: string | null;
  referenceImageUrl?: string | null;
  aspectRatio: string;
  durationSec: number;
  errorMessage?: string | null;
}

export default function PresenterPage() {
  const [providers, setProviders] = useState<ProviderOpt[]>([]);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [script, setScript] = useState("");
  const [aspectRatio, setAspectRatio] = useState("9:16");
  const [durationSec, setDurationSec] = useState(5);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);

  const loadClips = useCallback(async () => {
    try {
      const res = await fetch("/api/team/content-studio/creative/presenter");
      const json = await res.json();
      if (res.ok && json.success) setClips(json.data.clips || []);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/team/content-studio/creative/video-providers");
        const json = await res.json();
        if (res.ok && json.success) {
          const list: ProviderOpt[] = (json.data.providers || []).filter(
            (p: ProviderOpt) => p.supportsImageToVideo
          );
          setProviders(list);
          const firstConfigured = list.find((p) => p.configured);
          if (firstConfigured) {
            setProvider(firstConfigured.provider);
            setModel(firstConfigured.models[0]?.id || "");
          }
        }
      } catch {
        /* non-fatal */
      }
    })();
    loadClips();
  }, [loadClips]);

  // Poll while any clip is still processing.
  useEffect(() => {
    if (!clips.some((c) => c.status === "PROCESSING" || c.status === "QUEUED")) return;
    const t = setInterval(loadClips, 8000);
    return () => clearInterval(t);
  }, [clips, loadClips]);

  const activeProvider = providers.find((p) => p.provider === provider);
  const anyConfigured = providers.some((p) => p.configured);

  const generate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/team/content-studio/creative/presenter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageUrl: imageUrl.trim(),
          provider,
          model,
          script: script.trim() || undefined,
          aspectRatio,
          durationSec,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Generation failed");
      loadClips();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/team/content-studio/creative" className="inline-flex items-center gap-1 text-on-surface-variant hover:text-primary">
          <ArrowLeft className="h-4 w-4" /> Creative Studio
        </Link>
      </div>

      <div className="mb-4 flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
          <UserSquare2 className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-on-surface">Presenter Clip</h1>
          <p className="mt-1 text-sm text-on-surface-variant">
            Adds natural motion to an authorized faculty photo (image-to-video).
          </p>
        </div>
      </div>

      <div className="mb-4 flex items-start gap-2 rounded-lg border border-tertiary/40 bg-tertiary/10 p-3 text-xs text-on-surface">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-tertiary" />
        <span>
          This is <b>image-to-video motion only</b> — subtle head/body movement. It is{" "}
          <b>not lip-synced</b> to any script and is <b>not a true talking-head</b>. Use only
          authorized photos of the creator/faculty. The photo URL must be publicly reachable by the
          video provider.
        </span>
      </div>

      {!anyConfigured ? (
        <div className="rounded-xl border border-outline-variant bg-surface p-4 text-sm text-on-surface-variant">
          No image-to-video provider is configured yet. Add a provider API key (Runway, Kling,
          Replicate or Google Veo) in provider settings, then come back — no fake renders are shown.
        </div>
      ) : (
        <div className="rounded-xl border border-outline-variant bg-surface p-4">
          <label className="mb-1 block text-xs font-medium text-on-surface-variant">Faculty photo URL (public)</label>
          <input
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://…  (authorized, publicly accessible image)"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          />

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Provider</label>
              <select
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value);
                  const p = providers.find((x) => x.provider === e.target.value);
                  setModel(p?.models[0]?.id || "");
                }}
                className="w-full rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface"
              >
                {providers.map((p) => (
                  <option key={p.provider} value={p.provider} disabled={!p.configured}>
                    {p.label} {p.configured ? "" : "(not configured)"}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Model</label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface"
              >
                {(activeProvider?.models || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Aspect</label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value)}
                className="w-full rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface"
              >
                {(activeProvider?.aspectRatios || ["9:16", "16:9", "1:1"]).map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Seconds</label>
              <select
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value))}
                className="w-full rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface"
              >
                {(activeProvider?.durations || [5, 10]).map((d) => (
                  <option key={d} value={d}>
                    {d}s
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="mb-1 mt-3 block text-xs font-medium text-on-surface-variant">
            Mood / context (optional — guides expression, NOT lip-synced)
          </label>
          <textarea
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={2}
            placeholder="e.g. calm, encouraging intro for a NEET revision class"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          />

          <button
            onClick={generate}
            disabled={busy || !imageUrl.trim() || !provider || !model}
            className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserSquare2 className="h-4 w-4" />}
            {busy ? "Submitting…" : "Generate presenter clip"}
          </button>

          {err && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-error">
              <AlertCircle className="h-3.5 w-3.5" /> {err}
            </p>
          )}
        </div>
      )}

      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-on-surface">Your presenter clips</h2>
          <button
            onClick={loadClips}
            className="inline-flex items-center gap-1 rounded-md border border-outline-variant px-2 py-1 text-xs text-on-surface-variant hover:bg-surface-container"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>
        {clips.length === 0 ? (
          <p className="text-xs text-on-surface-variant">No clips yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {clips.map((c) => (
              <div key={c.id} className="rounded-xl border border-outline-variant bg-surface p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-on-surface">
                    {c.aspectRatio} · {c.durationSec}s
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 ${
                      c.status === "COMPLETED"
                        ? "bg-primary/15 text-primary"
                        : c.status === "FAILED"
                          ? "bg-error-container text-error"
                          : "bg-surface-container text-on-surface-variant"
                    }`}
                  >
                    {c.status}
                    {c.status === "PROCESSING" ? ` ${c.progress}%` : ""}
                  </span>
                </div>
                {c.status === "COMPLETED" && c.videoUrl ? (
                  <video src={c.videoUrl} controls className="w-full rounded-lg" />
                ) : c.status === "FAILED" ? (
                  <p className="text-xs text-error">{c.errorMessage || "Generation failed."}</p>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-on-surface-variant">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working…
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
