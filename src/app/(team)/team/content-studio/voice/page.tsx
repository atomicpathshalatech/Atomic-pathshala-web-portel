"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Mic,
  Square,
  Upload,
  Trash2,
  ArrowLeft,
  Sparkles,
  Loader2,
  Star,
  CheckCircle2,
  Play,
  UserCheck,
  AlertTriangle,
  Save,
  Wand2,
} from "lucide-react";

interface VoiceProfileRow {
  id: string;
  name: string;
  provider: string;
  externalVoiceId: string;
  language: string;
  isCloned: boolean;
  isDefault: boolean;
  consentStatus: string;
  isActive: boolean;
  preferredSettings: Record<string, number | boolean> | null;
  pronunciationJson: Record<string, string> | null;
}
interface ProviderStatus {
  provider: string;
  label: string;
  configured: boolean;
  supportsCloning: boolean;
}
interface SampleRow {
  id: string;
  url: string | null;
  durationSec: number | null;
  sizeBytes: number | null;
  included: boolean;
}
interface TestSample {
  id: string;
  label: string;
  audioUrl: string | null;
  approved: boolean;
  settingsJson: Record<string, number | boolean> | null;
}
interface HistoryRow {
  id: string;
  title: string;
  provider: string;
  createdAt: string;
  _count: { segments: number };
}

interface PendingSample {
  key: string;
  blobUrl: string;
  file: File;
  durationSec: number;
}

const TEST_SENTENCE =
  "Namaste! Aaj hum NEET ke liye Organic Chemistry mein Hybridisation, Electronegativity aur Resonance samjhenge.";

function measureDuration(blobUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => resolve(0);
    a.src = blobUrl;
  });
}

export default function CreatorVoiceStudioPage() {
  const [profiles, setProfiles] = useState<VoiceProfileRow[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [detail, setDetail] = useState<{ samples: SampleRow[]; testSamples: TestSample[]; history: HistoryRow[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Onboarding state
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [makeDefault, setMakeDefault] = useState(true);
  const [pending, setPending] = useState<PendingSample[]>([]);
  const [recording, setRecording] = useState(false);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Settings editor
  const [settings, setSettings] = useState({ stability: 0.5, similarityBoost: 0.9, style: 0.0, useSpeakerBoost: true });

  // A/B + prep
  const [abSamples, setAbSamples] = useState<TestSample[]>([]);
  const [prepText, setPrepText] = useState(TEST_SENTENCE);
  const [prepResult, setPrepResult] = useState<{ preparedText: string; suggestions: { type: string; excerpt: string; suggestion: string; reason: string }[] } | null>(null);

  const elevenConfigured = providers.find((p) => p.provider === "ELEVENLABS")?.configured;
  const selected = profiles.find((p) => p.id === selectedId) || null;

  const loadProfiles = useCallback(async () => {
    try {
      const res = await fetch("/api/team/content-studio/voice/profiles");
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to load voices");
      setProfiles(json.data.profiles);
      setProviders(json.data.providers);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load voices");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const loadDetail = useCallback(async (id: string) => {
    setDetail(null);
    setAbSamples([]);
    try {
      const res = await fetch(`/api/team/content-studio/voice/profiles/${id}`);
      const json = await res.json();
      if (res.ok && json.success) {
        setDetail({
          samples: json.data.profile.samples || [],
          testSamples: json.data.profile.testSamples || [],
          history: json.data.history || [],
        });
        const p = json.data.profile.preferredSettings || {};
        setSettings({
          stability: typeof p.stability === "number" ? p.stability : 0.5,
          similarityBoost: typeof p.similarityBoost === "number" ? p.similarityBoost : 0.9,
          style: typeof p.style === "number" ? p.style : 0.0,
          useSpeakerBoost: typeof p.useSpeakerBoost === "boolean" ? p.useSpeakerBoost : true,
        });
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // ---- recording ----
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const blobUrl = URL.createObjectURL(blob);
        const dur = await measureDuration(blobUrl);
        const file = new File([blob], `recording-${Date.now()}.webm`, { type: "audio/webm" });
        setPending((p) => [...p, { key: `${Date.now()}`, blobUrl, file, durationSec: dur }]);
      };
      recorder.start();
      mediaRef.current = recorder;
      setRecording(true);
    } catch {
      setError("Microphone access was denied or is unavailable.");
    }
  };
  const stopRecording = () => {
    mediaRef.current?.stop();
    setRecording(false);
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      const blobUrl = URL.createObjectURL(file);
      const dur = await measureDuration(blobUrl);
      setPending((p) => [...p, { key: `${Date.now()}-${file.name}`, blobUrl, file, durationSec: dur }]);
    }
    e.target.value = "";
  };

  const removePending = (key: string) => setPending((p) => p.filter((s) => s.key !== key));

  const totalDuration = pending.reduce((a, s) => a + (s.durationSec || 0), 0);

  const createClone = async () => {
    if (name.trim().length < 2) return setError("Please name this voice.");
    if (!consent) return setError("Please confirm this is your voice or you are authorized to use it.");
    if (pending.length === 0) return setError("Record or upload at least one sample.");
    setBusy("clone");
    setError(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("name", name.trim());
      fd.append("language", "hi");
      fd.append("consentStatus", "SELF_CONSENT");
      fd.append("setDefault", makeDefault ? "true" : "false");
      fd.append("durations", JSON.stringify(pending.map((s) => s.durationSec)));
      for (const s of pending) fd.append("files", s.file, s.file.name);

      const res = await fetch("/api/team/content-studio/voice/clone", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Cloning failed");
      setMsg(`Voice "${json.data.profile.name}" created from ${pending.length} sample(s).`);
      setPending([]);
      setName("");
      setConsent(false);
      await loadProfiles();
      setSelectedId(json.data.profile.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cloning failed");
    } finally {
      setBusy(null);
    }
  };

  const patchProfile = async (patch: Record<string, unknown>, successMsg: string) => {
    if (!selected) return;
    setBusy("patch");
    try {
      const res = await fetch("/api/team/content-studio/voice/profiles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selected.id, ...patch }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Update failed");
      setMsg(successMsg);
      await loadProfiles();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  };

  const runAbTest = async () => {
    if (!selected) return;
    setBusy("ab");
    setError(null);
    try {
      const res = await fetch("/api/team/content-studio/voice/ab-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate", voiceProfileId: selected.id, text: prepText }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "A/B test failed");
      setAbSamples(json.data.samples);
    } catch (e) {
      setError(e instanceof Error ? e.message : "A/B test failed");
    } finally {
      setBusy(null);
    }
  };

  const approveAb = async (testSampleId: string) => {
    if (!selected) return;
    setBusy(`approve-${testSampleId}`);
    try {
      const res = await fetch("/api/team/content-studio/voice/ab-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", voiceProfileId: selected.id, testSampleId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Approve failed");
      setMsg("Approved — these settings are now saved as this voice's preferred delivery.");
      await loadProfiles();
      await loadDetail(selected.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Approve failed");
    } finally {
      setBusy(null);
    }
  };

  const runPrepare = async () => {
    setBusy("prep");
    setPrepResult(null);
    try {
      const res = await fetch("/api/team/content-studio/voice/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: prepText, voiceProfileId: selected?.id }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Prepare failed");
      setPrepResult({ preparedText: json.data.preparedText, suggestions: json.data.suggestions });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Prepare failed");
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-on-surface-variant">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading voices…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <div>
        <Link href="/team/content-studio" className="inline-flex items-center gap-1.5 text-sm text-on-surface-variant hover:text-on-surface">
          <ArrowLeft className="h-4 w-4" /> Back to Studio
        </Link>
        <div className="mt-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
          <Sparkles className="h-4 w-4" /> Creator Voice Studio
        </div>
        <h1 className="mt-1 text-2xl font-bold text-on-surface">Your authentic voice</h1>
        <p className="text-sm text-on-surface-variant">
          Clone your real voice from clean recordings, tune its delivery, A/B test, and set it as the
          default for every voiceover. Four distinct things: your <b>original recordings</b> →
          <b> training audio</b> → your <b>cloned voice</b> → the <b>generated voiceover</b>.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-error/30 bg-error-container px-4 py-3 text-sm text-on-error-container">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {msg && (
        <div className="flex items-start gap-2 rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-3 text-sm text-green-600">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {!elevenConfigured && (
        <div className="rounded-lg border border-outline-variant/60 bg-surface-container-low px-4 py-3 text-sm text-on-surface-variant">
          ElevenLabs is not configured on the server. Voice cloning needs <code className="rounded bg-surface-container-high px-1 py-0.5 text-[11px]">ELEVENLABS_API_KEY</code> and a paid ElevenLabs plan.
        </div>
      )}

      {/* Existing voices */}
      <div className="rounded-xl border border-outline-variant/60 bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-on-surface">Your voices</h2>
        {profiles.length === 0 ? (
          <p className="text-sm text-on-surface-variant">No voice profiles yet. Create your first below.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {profiles.map((p) => (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm ${
                  selectedId === p.id ? "border-primary bg-primary/10 text-primary" : "border-outline-variant bg-surface text-on-surface hover:bg-surface-container"
                }`}
              >
                {p.isDefault && <Star className="h-3.5 w-3.5 fill-current" />}
                {p.isCloned ? <UserCheck className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                {p.name}
                <span className="text-[10px] text-on-surface-variant">{p.provider}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Onboarding */}
      <div className="rounded-xl border border-outline-variant/60 bg-surface p-4">
        <h2 className="mb-1 text-sm font-semibold text-on-surface">Create a new cloned voice</h2>
        <p className="mb-3 text-xs text-on-surface-variant">
          Add 1–5 clean samples (ideally 1–3 minutes total, no background noise). More good audio = a
          closer match. Your original recordings are always saved and never overwritten.
        </p>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          {recording ? (
            <button onClick={stopRecording} className="inline-flex items-center gap-1.5 rounded-lg bg-error px-3 py-2 text-sm font-medium text-on-error">
              <Square className="h-4 w-4" /> Stop recording
            </button>
          ) : (
            <button onClick={startRecording} className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container">
              <Mic className="h-4 w-4" /> Record sample
            </button>
          )}
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container">
            <Upload className="h-4 w-4" /> Upload audio
            <input type="file" accept="audio/*" multiple className="hidden" onChange={onUpload} />
          </label>
          {pending.length > 0 && (
            <span className="text-xs text-on-surface-variant">
              {pending.length} sample(s) · {totalDuration > 0 ? `${Math.round(totalDuration)}s total` : "duration unknown"}
            </span>
          )}
        </div>

        {pending.length > 0 && (
          <ul className="mb-3 space-y-1.5">
            {pending.map((s) => (
              <li key={s.key} className="flex items-center gap-2 rounded-lg border border-outline-variant/50 bg-surface-container-low px-3 py-2">
                <audio controls src={s.blobUrl} className="h-8 flex-1" />
                <span className="text-[11px] text-on-surface-variant">{s.durationSec > 0 ? `${Math.round(s.durationSec)}s` : "—"}</span>
                <button onClick={() => removePending(s.key)} className="text-on-surface-variant hover:text-error">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Voice name (e.g. Firoz — Educator Voice)"
            className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary focus:outline-none"
          />
          <div className="flex items-center gap-4 text-sm text-on-surface">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} /> Set as default
            </label>
          </div>
        </div>
        <label className="mt-2 flex items-start gap-2 text-xs text-on-surface-variant">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
          This is my own voice, or I am explicitly authorized to clone and use it.
        </label>

        <button
          onClick={createClone}
          disabled={busy === "clone"}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary/90 disabled:opacity-60"
        >
          {busy === "clone" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
          Create cloned voice
        </button>
      </div>

      {/* Selected profile management */}
      {selected && selected.isCloned && (
        <div className="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-on-surface">
              <UserCheck className="h-4 w-4 text-primary" /> {selected.name}
              {selected.isDefault && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-primary">Default</span>}
            </h2>
            {!selected.isDefault && (
              <button
                onClick={() => patchProfile({ isDefault: true }, "Set as the default creator voice.")}
                disabled={busy === "patch"}
                className="inline-flex items-center gap-1 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container"
              >
                <Star className="h-3.5 w-3.5" /> Set as default
              </button>
            )}
          </div>

          {/* Reference samples (training audio) */}
          <div>
            <p className="mb-1 text-xs font-semibold text-on-surface-variant">Reference / training audio</p>
            {(detail?.samples.length ?? 0) === 0 ? (
              <p className="text-xs text-on-surface-variant">No stored samples (voice created from an existing Voice ID).</p>
            ) : (
              <ul className="space-y-1">
                {detail?.samples.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 text-xs text-on-surface">
                    {s.url ? <audio controls src={s.url} className="h-7" /> : <span>sample</span>}
                    <span className="text-on-surface-variant">{s.durationSec ? `${Math.round(s.durationSec)}s` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Delivery settings */}
          <div>
            <p className="mb-2 text-xs font-semibold text-on-surface-variant">Preferred delivery settings</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([
                ["stability", "Stability"],
                ["similarityBoost", "Similarity"],
                ["style", "Style"],
              ] as const).map(([k, label]) => (
                <div key={k}>
                  <label className="flex justify-between text-[11px] text-on-surface-variant">
                    <span>{label}</span>
                    <span>{(settings[k] as number).toFixed(2)}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings[k] as number}
                    onChange={(e) => setSettings((s) => ({ ...s, [k]: Number(e.target.value) }))}
                    className="w-full"
                  />
                </div>
              ))}
            </div>
            <label className="mt-2 flex items-center gap-1.5 text-xs text-on-surface">
              <input
                type="checkbox"
                checked={settings.useSpeakerBoost}
                onChange={(e) => setSettings((s) => ({ ...s, useSpeakerBoost: e.target.checked }))}
              />
              Speaker boost (recommended — pushes output closer to your real voice)
            </label>
            <button
              onClick={() => patchProfile({ preferredSettings: settings }, "Saved preferred settings.")}
              disabled={busy === "patch"}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container"
            >
              <Save className="h-3.5 w-3.5" /> Save settings
            </button>
          </div>

          {/* A/B testing */}
          <div>
            <p className="mb-1 text-xs font-semibold text-on-surface-variant">A/B test &amp; approve</p>
            <p className="mb-2 text-[11px] text-on-surface-variant">
              Generates the same sentence with 3 delivery settings. Listen, then approve the one that
              sounds most like you — its settings become the default. (Similarity is a perceptual
              judgement; no tool guarantees an exact match.)
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={runAbTest}
                disabled={busy === "ab"}
                className="inline-flex items-center gap-1.5 rounded-lg bg-secondary/15 px-2.5 py-1.5 text-xs font-medium text-secondary hover:bg-secondary/25 disabled:opacity-60"
              >
                {busy === "ab" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Generate A/B samples
              </button>
            </div>
            {abSamples.length > 0 && (
              <ul className="mt-2 space-y-2">
                {abSamples.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 rounded-lg border border-outline-variant/50 bg-surface p-2">
                    <span className="w-24 shrink-0 text-xs font-medium text-on-surface">{s.label}</span>
                    {s.audioUrl && <audio controls src={s.audioUrl} className="h-8 flex-1" />}
                    <button
                      onClick={() => approveAb(s.id)}
                      disabled={busy === `approve-${s.id}`}
                      className="inline-flex items-center gap-1 rounded border border-green-500/40 bg-green-500/10 px-2 py-1 text-[11px] text-green-600 hover:bg-green-500/20"
                    >
                      <CheckCircle2 className="h-3 w-3" /> Approve
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Generation history */}
          {(detail?.history.length ?? 0) > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-on-surface-variant">Recent voiceovers with this voice</p>
              <ul className="space-y-1 text-xs text-on-surface">
                {detail?.history.map((h) => (
                  <li key={h.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{h.title}</span>
                    <span className="shrink-0 text-on-surface-variant">
                      {h._count.segments} seg · {new Date(h.createdAt).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Natural speech preview */}
      <div className="rounded-xl border border-outline-variant/60 bg-surface p-4">
        <h2 className="mb-1 text-sm font-semibold text-on-surface">Natural speech preview</h2>
        <p className="mb-2 text-xs text-on-surface-variant">
          Preview how a script will be prepared for TTS — pauses, emphasis and pronunciation are
          suggested without rewriting your words or changing scientific terms.
        </p>
        <textarea
          value={prepText}
          onChange={(e) => setPrepText(e.target.value)}
          rows={3}
          className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface focus:border-primary focus:outline-none"
        />
        <button
          onClick={runPrepare}
          disabled={busy === "prep"}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container disabled:opacity-60"
        >
          {busy === "prep" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
          Preview preparation
        </button>
        {prepResult && (
          <div className="mt-3 space-y-2">
            <div>
              <p className="text-[11px] font-semibold text-on-surface-variant">Prepared text (preview only)</p>
              <p className="whitespace-pre-wrap rounded-lg bg-surface-container-low p-2 text-sm text-on-surface">{prepResult.preparedText}</p>
            </div>
            {prepResult.suggestions.length > 0 && (
              <ul className="space-y-1">
                {prepResult.suggestions.map((s, i) => (
                  <li key={i} className="text-xs text-on-surface-variant">
                    <span className="rounded bg-surface-container-high px-1 py-0.5 text-[10px] font-medium text-secondary">{s.type}</span>{" "}
                    {s.reason} {s.excerpt ? <em>— “{s.excerpt}”</em> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
