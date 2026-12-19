"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Clapperboard, Loader2, ArrowLeft, AlertCircle, Image as ImageIcon, Clapperboard as ClipIcon, RefreshCw } from "lucide-react";

const ANIMATION_TYPES = [
  "CHEMISTRY",
  "MOLECULAR",
  "DIAGRAM",
  "CONCEPT",
  "INTRO",
  "LOGO",
  "AD",
  "FACULTY_INTRO",
] as const;

interface Clip {
  id: string;
  status: string;
  progress: number;
  videoUrl?: string | null;
  errorMessage?: string | null;
}
interface Scene {
  id: string;
  title: string;
  visualPrompt: string;
  chemistrySmiles?: string;
  chemistrySvg?: string;
  diagramSpec?: string;
  durationSec: number;
  cameraMovement?: string;
  transition?: string;
  narration?: string;
  motionLevel?: string;
  stillUrl?: string;
  clipVideoGenId?: string;
  clip?: Clip | null;
}
interface ProjectRow {
  id: string;
  title: string;
  animationType: string;
  aspectRatio: string;
  status: string;
}
interface ProviderOpt {
  provider: string;
  label: string;
  configured: boolean;
  models: Array<{ id: string; label: string }>;
  supportsImageToVideo: boolean;
}

export default function AnimationStudioPage() {
  const [title, setTitle] = useState("");
  const [animationType, setAnimationType] = useState<(typeof ANIMATION_TYPES)[number]>("CHEMISTRY");
  const [topic, setTopic] = useState("");
  const [subject, setSubject] = useState("Chemistry");
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [sceneCount, setSceneCount] = useState(5);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [recent, setRecent] = useState<ProjectRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [openProject, setOpenProject] = useState<ProjectRow | null>(null);
  const [sceneBusy, setSceneBusy] = useState<string | null>(null);

  const [providers, setProviders] = useState<ProviderOpt[]>([]);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");

  const loadRecent = useCallback(async () => {
    try {
      const res = await fetch("/api/team/content-studio/creative/animation");
      const json = await res.json();
      if (res.ok && json.success) setRecent(json.data.projects || []);
    } catch {
      /* non-fatal */
    }
  }, []);

  const openProjectById = useCallback(async (id: string) => {
    setErr(null);
    try {
      const res = await fetch(`/api/team/content-studio/creative/animation/${id}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Could not load project");
      setOpenId(id);
      setOpenProject(json.data.project);
      setScenes(json.data.scenes || []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load project");
    }
  }, []);

  useEffect(() => {
    loadRecent();
    (async () => {
      try {
        const res = await fetch("/api/team/content-studio/creative/video-providers");
        const json = await res.json();
        if (res.ok && json.success) {
          const list: ProviderOpt[] = json.data.providers || [];
          setProviders(list);
          const first = list.find((p) => p.configured);
          if (first) {
            setProvider(first.provider);
            setModel(first.models[0]?.id || "");
          }
        }
      } catch {
        /* non-fatal */
      }
    })();
  }, [loadRecent]);

  // Poll an open project while any motion clip is still processing.
  useEffect(() => {
    if (!openId) return;
    if (!scenes.some((s) => s.clip && (s.clip.status === "PROCESSING" || s.clip.status === "QUEUED"))) return;
    const t = setInterval(() => openProjectById(openId), 8000);
    return () => clearInterval(t);
  }, [openId, scenes, openProjectById]);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/team/content-studio/creative/animation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), animationType, topic: topic.trim() || undefined, subject: subject.trim() || undefined, aspectRatio, sceneCount }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Storyboard generation failed");
      await loadRecent();
      await openProjectById(json.data.project.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Storyboard generation failed");
    } finally {
      setBusy(false);
    }
  };

  const renderScene = async (sceneId: string, kind: "STILL" | "MOTION") => {
    if (!openId) return;
    setSceneBusy(`${sceneId}:${kind}`);
    setErr(null);
    try {
      const res = await fetch(`/api/team/content-studio/creative/animation/${openId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneId, kind, ...(kind === "MOTION" ? { provider, model } : {}) }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Render failed");
      await openProjectById(openId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Render failed");
    } finally {
      setSceneBusy(null);
    }
  };

  const activeProvider = providers.find((p) => p.provider === provider);
  const anyVideoConfigured = providers.some((p) => p.configured && p.supportsImageToVideo);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/team/content-studio/creative" className="inline-flex items-center gap-1 text-on-surface-variant hover:text-primary">
          <ArrowLeft className="h-4 w-4" /> Creative Studio
        </Link>
      </div>

      <div className="mb-5 flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
          <Clapperboard className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-on-surface">Animation Studio</h1>
          <p className="mt-1 text-sm text-on-surface-variant">
            Storyboard-based educational animations. Molecules are depicted exactly from SMILES;
            each scene renders a still, and optionally a motion clip where a video provider is
            connected. No fake renders.
          </p>
        </div>
      </div>

      {/* Create */}
      <div className="rounded-xl border border-outline-variant bg-surface p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title — e.g. SN1 vs SN2 mechanism"
            className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface sm:col-span-2"
          />
          <select value={animationType} onChange={(e) => setAnimationType(e.target.value as typeof animationType)} className="rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface">
            {ANIMATION_TYPES.map((t) => (
              <option key={t} value={t}>
                {t.replace(/_/g, " ")}
              </option>
            ))}
          </select>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject (Chemistry / Physics / Biology)" className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-xs text-on-surface" />
          <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic (optional)" className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-xs text-on-surface sm:col-span-2" />
          <select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)} className="rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface">
            {["16:9", "9:16", "1:1"].map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select value={sceneCount} onChange={(e) => setSceneCount(Number(e.target.value))} className="rounded-lg border border-outline-variant bg-surface px-2 py-2 text-xs text-on-surface">
            {[3, 4, 5, 6, 8].map((n) => (
              <option key={n} value={n}>
                {n} scenes
              </option>
            ))}
          </select>
        </div>
        <button
          onClick={create}
          disabled={busy || title.trim().length < 2}
          className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
          {busy ? "Building storyboard…" : "Generate storyboard"}
        </button>
        {err && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-error">
            <AlertCircle className="h-3.5 w-3.5" /> {err}
          </p>
        )}
      </div>

      {/* Open project scenes */}
      {openProject && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-on-surface">
              {openProject.title}{" "}
              <span className="text-on-surface-variant">
                · {openProject.animationType.replace(/_/g, " ")} · {openProject.aspectRatio}
              </span>
            </h2>
            <button onClick={() => openId && openProjectById(openId)} className="inline-flex items-center gap-1 rounded-md border border-outline-variant px-2 py-1 text-xs text-on-surface-variant hover:bg-surface-container">
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>

          {!anyVideoConfigured && (
            <p className="mb-2 text-[11px] italic text-on-surface-variant">
              No video provider connected — stills render now; motion clips become available once a
              provider API key is configured.
            </p>
          )}

          {anyVideoConfigured && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-on-surface-variant">Motion provider:</span>
              <select
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value);
                  const p = providers.find((x) => x.provider === e.target.value);
                  setModel(p?.models[0]?.id || "");
                }}
                className="rounded-lg border border-outline-variant bg-surface px-2 py-1 text-xs text-on-surface"
              >
                {providers.filter((p) => p.supportsImageToVideo).map((p) => (
                  <option key={p.provider} value={p.provider} disabled={!p.configured}>
                    {p.label} {p.configured ? "" : "(not configured)"}
                  </option>
                ))}
              </select>
              <select value={model} onChange={(e) => setModel(e.target.value)} className="rounded-lg border border-outline-variant bg-surface px-2 py-1 text-xs text-on-surface">
                {(activeProvider?.models || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-3">
            {scenes.map((s, i) => (
              <div key={s.id} className="rounded-xl border border-outline-variant bg-surface p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-on-surface">
                      {i + 1}. {s.title}{" "}
                      <span className="font-normal text-on-surface-variant">· {s.durationSec}s</span>
                    </h3>
                    <p className="mt-0.5 text-xs text-on-surface-variant">{s.visualPrompt}</p>
                    {s.narration && <p className="mt-1 text-xs italic text-on-surface">🎙 {s.narration}</p>}
                    <p className="mt-1 text-[11px] text-on-surface-variant">
                      {[s.cameraMovement, s.transition, s.motionLevel ? `Motion: ${s.motionLevel}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5">
                    <button
                      onClick={() => renderScene(s.id, "STILL")}
                      disabled={sceneBusy === `${s.id}:STILL`}
                      className="inline-flex items-center gap-1 rounded-lg bg-surface-container px-2.5 py-1.5 text-xs font-medium text-on-surface disabled:opacity-50"
                    >
                      {sceneBusy === `${s.id}:STILL` ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImageIcon className="h-3 w-3" />}
                      Still
                    </button>
                    {anyVideoConfigured && (
                      <button
                        onClick={() => renderScene(s.id, "MOTION")}
                        disabled={sceneBusy === `${s.id}:MOTION` || !provider || !model}
                        className="inline-flex items-center gap-1 rounded-lg bg-tertiary px-2.5 py-1.5 text-xs font-medium text-on-tertiary disabled:opacity-50"
                      >
                        {sceneBusy === `${s.id}:MOTION` ? <Loader2 className="h-3 w-3 animate-spin" /> : <ClipIcon className="h-3 w-3" />}
                        Motion
                      </button>
                    )}
                  </div>
                </div>

                {(s.chemistrySvg || s.stillUrl || s.clip) && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {s.chemistrySvg && (
                      <div className="rounded-lg border border-outline-variant bg-white p-2">
                        <div className="mb-1 text-[10px] font-semibold uppercase text-on-surface-variant">Structure</div>
                        <div className="[&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: s.chemistrySvg }} />
                      </div>
                    )}
                    {s.stillUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.stillUrl} alt={s.title} className="rounded-lg border border-outline-variant" />
                    )}
                    {s.clip && (
                      <div className="rounded-lg border border-outline-variant p-2 text-xs">
                        <div className="mb-1 font-medium text-on-surface">
                          Motion: {s.clip.status}
                          {s.clip.status === "PROCESSING" ? ` ${s.clip.progress}%` : ""}
                        </div>
                        {s.clip.status === "COMPLETED" && s.clip.videoUrl ? (
                          <video src={s.clip.videoUrl} controls className="w-full rounded" />
                        ) : s.clip.status === "FAILED" ? (
                          <p className="text-error">{s.clip.errorMessage || "Failed."}</p>
                        ) : (
                          <div className="flex items-center gap-1.5 text-on-surface-variant">
                            <Loader2 className="h-3 w-3 animate-spin" /> Rendering…
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent */}
      {recent.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-on-surface">Recent animations</h2>
          <ul className="space-y-1.5">
            {recent.map((p) => (
              <li key={p.id}>
                <button
                  onClick={() => openProjectById(p.id)}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs hover:border-primary ${
                    openId === p.id ? "border-primary bg-primary/5" : "border-outline-variant bg-surface"
                  }`}
                >
                  <span className="truncate text-on-surface">{p.title}</span>
                  <span className="ml-2 shrink-0 text-on-surface-variant">
                    {p.animationType.replace(/_/g, " ")} · {p.status}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
