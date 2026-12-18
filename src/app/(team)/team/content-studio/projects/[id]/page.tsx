"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Sparkles,
  ArrowLeft,
  RefreshCw,
  Check,
  AlertTriangle,
  Loader2,
  ChevronDown,
  ChevronRight,
  History,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Wand2,
  Pencil,
  Save,
  X,
  PlayCircle,
} from "lucide-react";
import {
  PACKAGE_SECTION_KEYS,
  SECTION_LABELS,
  SECTION_ON_DEMAND_MEDIA,
  PackageSectionKey,
} from "@/lib/ai-studio/production/package-sections";
import YoutubePackagePanel from "./YoutubePackagePanel";

type SectionStatus = "PENDING" | "GENERATING" | "READY" | "STALE" | "APPROVED" | "FAILED";

interface SectionVersion {
  id: string;
  versionNumber: number;
  label: string;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

interface PackageSection {
  id: string;
  sectionKey: PackageSectionKey;
  status: SectionStatus;
  version: number;
  payloadJson: Record<string, unknown> | null;
  provider: string | null;
  model: string | null;
  errorMessage: string | null;
  updatedAt: string;
  _count?: { versions: number };
}

interface PackageProject {
  id: string;
  title: string;
  type: string;
  status: string;
  topic: string | null;
  subject: string | null;
  targetAudience: string | null;
  platform: string | null;
  language: string;
}

interface PackageJob {
  id: string;
  status: string;
  progress: number;
  errorMessage: string | null;
}

const STEPS = ["IDEA", "RESEARCH", "CREATE", "REVIEW", "EXPORT"] as const;

function stepIndexFor(status: string): number {
  switch (status) {
    case "IDEA":
      return 0;
    case "RESEARCHING":
    case "PLANNED":
      return 1;
    case "SCRIPT_READY":
    case "PRODUCTION":
      return 2;
    case "EDITING":
    case "REVIEW":
      return 3;
    case "APPROVED":
    case "PUBLISHED":
      return 4;
    default:
      return 0;
  }
}

const STATUS_STYLE: Record<SectionStatus, { label: string; cls: string }> = {
  PENDING: { label: "Queued", cls: "bg-surface-container-high text-on-surface-variant" },
  GENERATING: { label: "Generating…", cls: "bg-primary/15 text-primary" },
  READY: { label: "Ready", cls: "bg-tertiary/15 text-tertiary" },
  STALE: { label: "Needs regeneration", cls: "bg-error/15 text-error" },
  APPROVED: { label: "Approved", cls: "bg-green-500/15 text-green-500" },
  FAILED: { label: "Failed", cls: "bg-error-container text-on-error-container" },
};

function titleCase(k: string) {
  return k
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

const HIDDEN_KEYS = new Set([
  "planId",
  "scriptId",
  "storyboardId",
  "seoPackageId",
  "note",
]);

export default function PackageDashboardPage() {
  const params = useParams();
  const projectId = String(params?.id || "");

  const [project, setProject] = useState<PackageProject | null>(null);
  const [sections, setSections] = useState<PackageSection[]>([]);
  const [job, setJob] = useState<PackageJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ STRATEGY: true });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [mediaMsg, setMediaMsg] = useState<Record<string, string>>({});
  const [versions, setVersions] = useState<Record<string, SectionVersion[]>>({});
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/team/content-studio/projects/${projectId}/package`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to load package");
      setProject(json.data.project);
      setSections(json.data.sections);
      setJob(json.data.job);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load package");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  // Poll while anything is in flight.
  useEffect(() => {
    const inFlight =
      job?.status === "PROCESSING" ||
      sections.some((s) => s.status === "GENERATING" || s.status === "PENDING");
    if (inFlight) {
      pollRef.current = setTimeout(load, 2500);
      return () => {
        if (pollRef.current) clearTimeout(pollRef.current);
      };
    }
  }, [job, sections, load]);

  const sectionAction = async (key: string, body: Record<string, unknown>) => {
    setBusyKey(key);
    try {
      const res = await fetch(
        `/api/team/content-studio/projects/${projectId}/package/sections/${key}`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Action failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyKey(null);
    }
  };

  const regenerateAll = async () => {
    setBusyKey("__all__");
    try {
      const res = await fetch(`/api/team/content-studio/projects/${projectId}/package`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Could not start generation");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start generation");
    } finally {
      setBusyKey(null);
    }
  };

  const loadVersions = async (key: string) => {
    try {
      const res = await fetch(
        `/api/team/content-studio/projects/${projectId}/package/sections/${key}`
      );
      const json = await res.json();
      if (res.ok && json.success) {
        setVersions((v) => ({ ...v, [key]: json.data.section.versions || [] }));
      }
    } catch {
      /* ignore */
    }
  };

  const saveEdit = async (key: string, payload: Record<string, unknown>) => {
    setBusyKey(key);
    try {
      const res = await fetch(
        `/api/team/content-studio/projects/${projectId}/package/sections/${key}`,
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload }) }
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Save failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusyKey(null);
    }
  };

  const generateMedia = async (key: PackageSectionKey, payload: Record<string, unknown> | null) => {
    setBusyKey(`media-${key}`);
    setMediaMsg((m) => ({ ...m, [key]: "" }));
    try {
      // VOICE is a two-step flow: create the voiceover (the server attaches the
      // creator's default cloned voice automatically) then synthesize the audio.
      if (key === "VOICE") {
        const voText = String(payload?.voiceoverScript || "").slice(0, 39000);
        if (voText.trim().length < 3) throw new Error("Pehle voiceover script generate karein.");
        const createRes = await fetch(`/api/team/content-studio/projects/${projectId}/voice`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `${project?.title || "Voiceover"} — Package`.slice(0, 150),
            rawText: voText,
            preset: "EDUCATIONAL",
          }),
        });
        const createJson = await createRes.json();
        if (!createRes.ok || !createJson.success) throw new Error(createJson.error || "Could not create voiceover");
        const vo = createJson.data.voiceover as { id: string; provider: string; voiceProfileId: string | null };
        const genRes = await fetch(`/api/team/content-studio/projects/${projectId}/voice/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ voiceoverId: vo.id }),
        });
        const genJson = await genRes.json();
        if (!genRes.ok || !genJson.success) throw new Error(genJson.error || "Voice synthesis failed");
        const label = vo.voiceProfileId
          ? `your ${vo.provider} voice`
          : `${vo.provider} (generic — set a cloned voice as default in Creator Voice Studio)`;
        setMediaMsg((m) => ({ ...m, [key]: `Voiceover audio generated with ${label}.` }));
        return;
      }

      let url = "";
      let body: Record<string, unknown> = {};
      if (key === "THUMBNAIL") {
        const concepts = (payload?.concepts as Array<Record<string, unknown>>) || [];
        const first = concepts[0] || {};
        url = `/api/team/content-studio/projects/${projectId}/thumbnails`;
        body = {
          action: "GENERATE_IMAGE",
          prompt: String(first.backgroundPrompt || first.headlineText || project?.topic || "thumbnail").slice(0, 2000),
          width: 1280,
          height: 720,
        };
      } else if (key === "MUSIC") {
        const sugg = (payload?.musicSuggestions as Array<Record<string, unknown>>) || [];
        const first = sugg[0] || {};
        url = `/api/team/content-studio/projects/${projectId}/music`;
        body = {
          provider: "ELEVENLABS_MUSIC",
          kind: "MUSIC",
          prompt: String(first.reason || first.placement || `${project?.topic} background music`).slice(0, 2000),
          durationSec: 20,
        };
      } else if (key === "VISUALS") {
        const scenes = (payload?.scenes as Array<Record<string, unknown>>) || [];
        const first = scenes[0] || {};
        url = `/api/team/content-studio/projects/${projectId}/video`;
        body = {
          provider: "RUNWAY",
          mode: "TEXT_TO_VIDEO",
          prompt: String(first.visualPrompt || project?.topic || "educational b-roll").slice(0, 4000),
          durationSec: 5,
        };
      }
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Could not start media generation");
      setMediaMsg((m) => ({ ...m, [key]: "Started — track progress in the Studio jobs queue." }));
    } catch (e) {
      setMediaMsg((m) => ({ ...m, [key]: e instanceof Error ? e.message : "Media generation failed" }));
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-on-surface-variant">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading package…
      </div>
    );
  }

  const currentStep = project ? stepIndexFor(project.status) : 0;
  const ordered = PACKAGE_SECTION_KEYS.map((k) => sections.find((s) => s.sectionKey === k)).filter(
    Boolean
  ) as PackageSection[];
  const anyInFlight =
    job?.status === "PROCESSING" || sections.some((s) => s.status === "GENERATING" || s.status === "PENDING");

  return (
    <div className="space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link
            href="/team/content-studio"
            className="inline-flex items-center gap-1.5 text-sm text-on-surface-variant hover:text-on-surface"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Studio
          </Link>
          <div className="mt-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="h-4 w-4" />
            Content Package
          </div>
          <h1 className="mt-1 truncate text-2xl font-bold text-on-surface">{project?.title}</h1>
          <p className="text-sm text-on-surface-variant">
            {project?.type?.replace(/_/g, " ")} · {project?.targetAudience || "—"} · {project?.language}
          </p>
        </div>
        <button
          onClick={regenerateAll}
          disabled={busyKey === "__all__" || anyInFlight}
          className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${busyKey === "__all__" ? "animate-spin" : ""}`} />
          Regenerate all
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-error/30 bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </div>
      )}

      {/* Stepper */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-outline-variant/60 bg-surface p-3">
        {STEPS.map((step, i) => (
          <React.Fragment key={step}>
            <div
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${
                i < currentStep
                  ? "bg-tertiary/15 text-tertiary"
                  : i === currentStep
                  ? "bg-primary text-on-primary"
                  : "bg-surface-container text-on-surface-variant"
              }`}
            >
              {i < currentStep && <Check className="h-3.5 w-3.5" />}
              {step}
            </div>
            {i < STEPS.length - 1 && <div className="h-px w-5 shrink-0 bg-outline-variant" />}
          </React.Fragment>
        ))}
      </div>

      {/* Overall progress */}
      {anyInFlight && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="flex items-center gap-2 text-sm text-on-surface">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            Building your package… {job ? `${job.progress}%` : ""}
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-container-high">
            <div className="h-full bg-primary transition-all" style={{ width: `${job?.progress ?? 10}%` }} />
          </div>
        </div>
      )}

      {/* Complete YouTube Package (Prompt 04) — consolidates SEO + thumbnail + intent + gap */}
      {projectId && <YoutubePackagePanel projectId={projectId} />}

      {/* Sections */}
      <div className="space-y-3">
        {ordered.map((section) => {
          const key = section.sectionKey;
          const isOpen = expanded[key];
          const st = STATUS_STYLE[section.status];
          const mediaLabel = SECTION_ON_DEMAND_MEDIA[key];
          return (
            <div key={key} className="overflow-hidden rounded-xl border border-outline-variant/60 bg-surface">
              <button
                onClick={() => setExpanded((e) => ({ ...e, [key]: !e[key] }))}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-container-low"
              >
                <div className="flex items-center gap-2">
                  {isOpen ? (
                    <ChevronDown className="h-4 w-4 text-on-surface-variant" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-on-surface-variant" />
                  )}
                  <span className="font-semibold text-on-surface">{SECTION_LABELS[key]}</span>
                  {section.version > 0 && (
                    <span className="text-xs text-on-surface-variant">v{section.version}</span>
                  )}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                  {section.status === "GENERATING" && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
                  {st.label}
                </span>
              </button>

              {isOpen && (
                <div className="border-t border-outline-variant/60 px-4 py-4">
                  {section.status === "FAILED" && (
                    <div className="mb-3 flex items-start gap-2 rounded-lg bg-error-container px-3 py-2 text-sm text-on-error-container">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{section.errorMessage || "Generation failed."}</span>
                    </div>
                  )}
                  {section.status === "STALE" && (
                    <div className="mb-3 flex items-start gap-2 rounded-lg bg-error/10 px-3 py-2 text-sm text-error">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>An upstream section changed. Regenerate to refresh this content.</span>
                    </div>
                  )}

                  <SectionBody
                    sectionKey={key}
                    payload={section.payloadJson}
                    editable={section.status !== "GENERATING" && section.status !== "PENDING"}
                    busy={busyKey === key}
                    onSave={(p) => saveEdit(key, p)}
                  />

                  {/* Actions */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-outline-variant/40 pt-3">
                    <button
                      onClick={() => sectionAction(key, { action: "regenerate" })}
                      disabled={busyKey === key || section.status === "APPROVED"}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container disabled:opacity-50"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Regenerate
                    </button>

                    {section.status === "APPROVED" ? (
                      <button
                        onClick={() => sectionAction(key, { action: "unapprove" })}
                        disabled={busyKey === key}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Un-approve
                      </button>
                    ) : (
                      <button
                        onClick={() => sectionAction(key, { action: "approve" })}
                        disabled={busyKey === key || !["READY", "STALE"].includes(section.status)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-green-500/40 bg-green-500/10 px-2.5 py-1.5 text-xs font-medium text-green-600 hover:bg-green-500/20 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                    )}

                    <button
                      onClick={() => {
                        if (!versions[key]) loadVersions(key);
                        setExpanded((e) => ({ ...e, [`${key}__v`]: !e[`${key}__v`] }));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container"
                    >
                      <History className="h-3.5 w-3.5" />
                      Versions
                    </button>

                    {mediaLabel && (
                      <button
                        onClick={() => generateMedia(key, section.payloadJson)}
                        disabled={busyKey === `media-${key}` || section.status === "PENDING"}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-secondary/15 px-2.5 py-1.5 text-xs font-medium text-secondary hover:bg-secondary/25 disabled:opacity-50"
                      >
                        {busyKey === `media-${key}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <PlayCircle className="h-3.5 w-3.5" />
                        )}
                        {mediaLabel}
                      </button>
                    )}
                  </div>

                  {mediaMsg[key] && (
                    <p className="mt-2 text-xs text-on-surface-variant">{mediaMsg[key]}</p>
                  )}

                  {key === "VOICE" && (
                    <p className="mt-2 text-xs text-on-surface-variant">
                      Audio uses your default cloned voice.{" "}
                      <Link href="/team/content-studio/voice" className="font-medium text-primary hover:underline">
                        Clone, tune or A/B test your voice →
                      </Link>
                    </p>
                  )}

                  {/* Version history */}
                  {expanded[`${key}__v`] && (
                    <div className="mt-3 rounded-lg border border-outline-variant/50 bg-surface-container-low p-3">
                      <p className="mb-2 text-xs font-semibold text-on-surface-variant">Version history</p>
                      {(versions[key] || []).length === 0 ? (
                        <p className="text-xs text-on-surface-variant">No versions yet.</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {(versions[key] || []).map((v) => (
                            <li key={v.id} className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-on-surface">
                                {v.label}{" "}
                                <span className="text-on-surface-variant">
                                  · {new Date(v.createdAt).toLocaleString()}
                                </span>
                              </span>
                              <button
                                onClick={() => sectionAction(key, { action: "restore", versionId: v.id })}
                                disabled={busyKey === key || section.status === "APPROVED"}
                                className="inline-flex items-center gap-1 rounded border border-outline-variant bg-surface px-2 py-0.5 text-[11px] text-on-surface hover:bg-surface-container disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Restore
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- */
/* Section body: readable rendering + inline edit of text / list fields. */
/* --------------------------------------------------------------------- */

function SectionBody({
  sectionKey,
  payload,
  editable,
  busy,
  onSave,
}: {
  sectionKey: PackageSectionKey;
  payload: Record<string, unknown> | null;
  editable: boolean;
  busy: boolean;
  onSave: (payload: Record<string, unknown>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, unknown>>({});

  if (!payload || Object.keys(payload).length === 0) {
    return <p className="text-sm text-on-surface-variant">Nothing generated yet.</p>;
  }

  const entries = Object.entries(payload).filter(([k]) => !HIDDEN_KEYS.has(k));
  const note = payload.note as string | undefined;

  const startEdit = () => {
    setDraft({ ...payload });
    setEditing(true);
  };
  const save = () => {
    onSave(draft);
    setEditing(false);
  };

  return (
    <div className="space-y-3">
      {entries.map(([k, v]) => {
        if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) return null;
        const label = titleCase(k);

        // Editing: strings and string-arrays become inputs.
        if (editing && typeof v === "string") {
          return (
            <div key={k}>
              <label className="mb-1 block text-xs font-semibold text-on-surface-variant">{label}</label>
              <textarea
                value={String(draft[k] ?? "")}
                onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                rows={Math.min(10, Math.max(2, String(draft[k] ?? "").length / 70))}
                className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface focus:border-primary focus:outline-none"
              />
            </div>
          );
        }
        if (editing && Array.isArray(v) && v.every((x) => typeof x === "string")) {
          return (
            <div key={k}>
              <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
                {label} <span className="font-normal">(one per line)</span>
              </label>
              <textarea
                value={(draft[k] as string[])?.join("\n") ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, [k]: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) }))
                }
                rows={Math.min(10, Math.max(2, (v as string[]).length + 1))}
                className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface focus:border-primary focus:outline-none"
              />
            </div>
          );
        }

        return (
          <div key={k}>
            <p className="mb-1 text-xs font-semibold text-on-surface-variant">{label}</p>
            <ValueView value={v} />
          </div>
        );
      })}

      {note && !editing && <p className="text-xs italic text-on-surface-variant">{note}</p>}

      {editable && (
        <div className="pt-1">
          {editing ? (
            <div className="flex items-center gap-2">
              <button
                onClick={save}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-on-primary hover:bg-primary/90 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                Save edits
              </button>
              <button
                onClick={() => setEditing(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-medium text-on-surface hover:bg-surface-container"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit this section
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ValueView({ value }: { value: unknown }) {
  if (typeof value === "string") {
    return <p className="whitespace-pre-wrap text-sm text-on-surface">{value}</p>;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return <p className="text-sm text-on-surface">{String(value)}</p>;
  }
  if (Array.isArray(value)) {
    if (value.every((x) => typeof x === "string" || typeof x === "number")) {
      return (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-on-surface">
          {value.map((x, i) => (
            <li key={i}>{String(x)}</li>
          ))}
        </ul>
      );
    }
    return (
      <div className="space-y-2">
        {value.map((x, i) => (
          <div key={i} className="rounded-lg border border-outline-variant/50 bg-surface-container-low p-2.5">
            <ValueView value={x} />
          </div>
        ))}
      </div>
    );
  }
  if (value && typeof value === "object") {
    return (
      <div className="space-y-1">
        {Object.entries(value as Record<string, unknown>)
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
          .map(([k, v]) => (
            <div key={k} className="text-sm">
              <span className="text-on-surface-variant">{titleCase(k)}: </span>
              {typeof v === "string" || typeof v === "number" ? (
                <span className="text-on-surface">{String(v)}</span>
              ) : (
                <ValueView value={v} />
              )}
            </div>
          ))}
      </div>
    );
  }
  return null;
}
