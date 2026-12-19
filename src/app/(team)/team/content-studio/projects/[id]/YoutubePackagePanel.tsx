"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Youtube,
  Loader2,
  RefreshCw,
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
  Save,
  Sparkles,
} from "lucide-react";

interface TitleOption {
  title: string;
  type?: string;
  misleadingRisk?: string;
  reasoning?: string;
}
interface ThumbnailConceptRef {
  id: string;
  style: string;
  headlineText: string;
}
interface AudienceIntent {
  summary?: string;
  intents?: Array<{ query: string; why: string }>;
}
interface CompetitorGap {
  summary?: string;
  gaps?: string[];
  evidence?: Array<{ title: string; url: string }>;
}
interface YoutubePackage {
  id: string;
  primaryTitle: string;
  primaryTitleReason: string | null;
  titleOptions: TitleOption[] | null;
  description: string | null;
  openingLines: string[] | null;
  chapters: Array<{ timestamp: string; title: string }> | null;
  hashtags: string[];
  tags: string[];
  targetSearchPhrases: string[];
  relatedKeywords: string[];
  playlistRecommendation: string | null;
  pinnedComment: string | null;
  cta: string | null;
  thumbnailConceptIds: ThumbnailConceptRef[] | null;
  audienceIntent: AudienceIntent | null;
  competitorGap: CompetitorGap | null;
  publishingStrategy: string | null;
  createdAt: string;
}

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 rounded-md border border-outline-variant bg-surface px-2 py-1 text-xs text-on-surface-variant hover:bg-surface-container"
    >
      {done ? <Check className="h-3 w-3 text-tertiary" /> : <Copy className="h-3 w-3" />}
      {label || (done ? "Copied" : "Copy")}
    </button>
  );
}

function buildFullExport(p: YoutubePackage): string {
  const lines: string[] = [];
  lines.push(`PRIMARY TITLE:\n${p.primaryTitle}`);
  if (p.primaryTitleReason) lines.push(`\nWhy this title: ${p.primaryTitleReason}`);
  if (p.titleOptions?.length) {
    lines.push(`\nALTERNATIVE TITLES:`);
    p.titleOptions.forEach((t, i) => lines.push(`${i + 1}. ${t.title}${t.misleadingRisk ? ` [risk: ${t.misleadingRisk}]` : ""}`));
  }
  if (p.openingLines?.length) lines.push(`\nOPENING LINES:\n${p.openingLines.join("\n")}`);
  if (p.description) lines.push(`\nDESCRIPTION:\n${p.description}`);
  if (p.chapters?.length) lines.push(`\nCHAPTERS:\n${p.chapters.map((c) => `${c.timestamp} ${c.title}`).join("\n")}`);
  if (p.targetSearchPhrases?.length) lines.push(`\nTARGET SEARCH PHRASES:\n${p.targetSearchPhrases.join(", ")}`);
  if (p.relatedKeywords?.length) lines.push(`\nRELATED KEYWORDS:\n${p.relatedKeywords.join(", ")}`);
  if (p.tags?.length) lines.push(`\nTAGS:\n${p.tags.join(", ")}`);
  if (p.hashtags?.length) lines.push(`\nHASHTAGS:\n${p.hashtags.join(" ")}`);
  if (p.playlistRecommendation) lines.push(`\nPLAYLIST:\n${p.playlistRecommendation}`);
  if (p.pinnedComment) lines.push(`\nPINNED COMMENT:\n${p.pinnedComment}`);
  if (p.cta) lines.push(`\nCTA:\n${p.cta}`);
  if (p.publishingStrategy) lines.push(`\nPUBLISHING STRATEGY:\n${p.publishingStrategy}`);
  return lines.join("\n");
}

const EDITABLE_FIELDS: Array<{ key: keyof YoutubePackage; label: string; area?: boolean }> = [
  { key: "primaryTitle", label: "Primary title" },
  { key: "description", label: "Description", area: true },
  { key: "playlistRecommendation", label: "Playlist recommendation", area: true },
  { key: "cta", label: "CTA", area: true },
  { key: "publishingStrategy", label: "Publishing strategy", area: true },
];

export default function YoutubePackagePanel({ projectId }: { projectId: string }) {
  const [pkg, setPkg] = useState<YoutubePackage | null>(null);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/team/content-studio/projects/${projectId}/youtube-package`);
      const json = await res.json();
      if (res.ok) setPkg(json.data?.package ?? null);
    } catch {
      /* best-effort */
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const build = async () => {
    setBuilding(true);
    setError(null);
    try {
      const res = await fetch(`/api/team/content-studio/projects/${projectId}/youtube-package`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Build failed");
      setPkg(json.data.package);
      setEdits({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Build failed");
    } finally {
      setBuilding(false);
    }
  };

  const saveEdits = async () => {
    if (!pkg || Object.keys(edits).length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/team/content-studio/projects/${projectId}/youtube-package`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ youtubePackageId: pkg.id, ...edits }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save failed");
      setPkg(json.data.package);
      setEdits({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const fieldVal = (k: keyof YoutubePackage) =>
    edits[k] !== undefined ? edits[k] : ((pkg?.[k] as string | null) ?? "");

  return (
    <div className="rounded-xl border border-outline-variant/60 bg-surface">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-4 py-3"
      >
        <span className="flex items-center gap-2 font-semibold text-on-surface">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <Youtube className="h-4 w-4 text-primary" />
          Complete YouTube Package
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
            Optimize
          </span>
        </span>
        {pkg && <span className="text-xs text-on-surface-variant">built {new Date(pkg.createdAt).toLocaleDateString()}</span>}
      </button>

      {open && (
        <div className="space-y-4 border-t border-outline-variant/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={build}
              disabled={building}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary hover:bg-primary/90 disabled:opacity-60"
            >
              {building ? <Loader2 className="h-4 w-4 animate-spin" /> : pkg ? <RefreshCw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
              {building ? "Assembling…" : pkg ? "Rebuild package" : "Optimize for YouTube"}
            </button>
            {pkg && <CopyButton text={buildFullExport(pkg)} label="Copy full package" />}
            {pkg && Object.keys(edits).length > 0 && (
              <button
                onClick={saveEdits}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save edits
              </button>
            )}
          </div>

          <p className="text-xs text-on-surface-variant">
            Assembled from your real SEO package, thumbnail concepts, search intent and competitor
            references. No invented metrics, no CTR/virality promises.
          </p>

          {error && (
            <div className="rounded-lg border border-error/30 bg-error-container px-3 py-2 text-sm text-on-error-container">
              {error}
            </div>
          )}

          {loading && !pkg ? (
            <div className="flex items-center gap-2 py-6 text-sm text-on-surface-variant">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : !pkg ? (
            <p className="py-4 text-sm text-on-surface-variant">
              No YouTube package yet. Click “Optimize for YouTube” to assemble one from this project.
            </p>
          ) : (
            <div className="space-y-5">
              {/* Primary title */}
              <section>
                <div className="mb-1 flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Primary recommended title</h4>
                  <CopyButton text={fieldVal("primaryTitle")} />
                </div>
                <input
                  value={fieldVal("primaryTitle")}
                  onChange={(e) => setEdits((p) => ({ ...p, primaryTitle: e.target.value }))}
                  className="w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2 text-sm font-semibold text-on-surface"
                />
                {pkg.primaryTitleReason && (
                  <p className="mt-1 text-xs text-on-surface-variant">Why: {pkg.primaryTitleReason}</p>
                )}
              </section>

              {/* Alternative titles */}
              {pkg.titleOptions && pkg.titleOptions.length > 0 && (
                <Block title="Alternative titles">
                  <ul className="space-y-1">
                    {pkg.titleOptions.map((t, i) => (
                      <li key={i} className="flex items-start justify-between gap-2 text-sm text-on-surface">
                        <span>
                          {t.title}
                          {t.misleadingRisk && t.misleadingRisk !== "LOW" && (
                            <span className="ml-1 text-xs text-error">[risk: {t.misleadingRisk}]</span>
                          )}
                        </span>
                        <CopyButton text={t.title} />
                      </li>
                    ))}
                  </ul>
                </Block>
              )}

              {/* Opening lines */}
              {pkg.openingLines && pkg.openingLines.length > 0 && (
                <Block title="Opening description lines">
                  <ul className="list-disc space-y-1 pl-5 text-sm text-on-surface">
                    {pkg.openingLines.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </Block>
              )}

              {/* Editable free-text fields */}
              {EDITABLE_FIELDS.filter((f) => f.key !== "primaryTitle").map((f) => {
                const v = fieldVal(f.key);
                if (!v && !edits[f.key]) return null;
                return (
                  <section key={String(f.key)}>
                    <div className="mb-1 flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{f.label}</h4>
                      <CopyButton text={v} />
                    </div>
                    <textarea
                      value={v}
                      rows={f.key === "description" ? 6 : 2}
                      onChange={(e) => setEdits((p) => ({ ...p, [f.key]: e.target.value }))}
                      className="w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface"
                    />
                  </section>
                );
              })}

              {/* Chapters */}
              {pkg.chapters && pkg.chapters.length > 0 && (
                <Block title="Chapters">
                  <ul className="space-y-0.5 text-sm text-on-surface">
                    {pkg.chapters.map((c, i) => (
                      <li key={i}>
                        <span className="text-on-surface-variant">{c.timestamp}</span> {c.title}
                      </li>
                    ))}
                  </ul>
                </Block>
              )}

              {/* Keyword chips */}
              <ChipBlock title="Target search phrases" items={pkg.targetSearchPhrases} />
              <ChipBlock title="Related keywords" items={pkg.relatedKeywords} />
              <ChipBlock title="Tags" items={pkg.tags} />
              <ChipBlock title="Hashtags" items={pkg.hashtags} />

              {/* Pinned comment */}
              {pkg.pinnedComment && (
                <Block title="Pinned comment">
                  <p className="whitespace-pre-wrap text-sm text-on-surface">{pkg.pinnedComment}</p>
                </Block>
              )}

              {/* Audience intent */}
              {pkg.audienceIntent && (pkg.audienceIntent.summary || pkg.audienceIntent.intents?.length) && (
                <Block title="Audience intent">
                  {pkg.audienceIntent.summary && <p className="text-sm text-on-surface">{pkg.audienceIntent.summary}</p>}
                  {pkg.audienceIntent.intents && pkg.audienceIntent.intents.length > 0 && (
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-on-surface-variant">
                      {pkg.audienceIntent.intents.map((it, i) => (
                        <li key={i}>
                          <span className="text-on-surface">{it.query}</span> — {it.why}
                        </li>
                      ))}
                    </ul>
                  )}
                </Block>
              )}

              {/* Competitor gap */}
              {pkg.competitorGap && (pkg.competitorGap.summary || pkg.competitorGap.gaps?.length) && (
                <Block title="Competitor content gap">
                  {pkg.competitorGap.summary && <p className="text-sm text-on-surface">{pkg.competitorGap.summary}</p>}
                  {pkg.competitorGap.gaps && pkg.competitorGap.gaps.length > 0 && (
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-on-surface-variant">
                      {pkg.competitorGap.gaps.map((g, i) => (
                        <li key={i}>{g}</li>
                      ))}
                    </ul>
                  )}
                  {pkg.competitorGap.evidence && pkg.competitorGap.evidence.length > 0 && (
                    <div className="mt-1 space-y-0.5 text-xs text-on-surface-variant">
                      {pkg.competitorGap.evidence.map((e, i) => (
                        <a key={i} href={e.url} target="_blank" rel="noreferrer" className="block truncate text-primary hover:underline">
                          {e.title}
                        </a>
                      ))}
                    </div>
                  )}
                </Block>
              )}

              {/* Thumbnail concepts */}
              {pkg.thumbnailConceptIds && pkg.thumbnailConceptIds.length > 0 && (
                <Block title="Thumbnail concepts">
                  <ul className="space-y-1 text-sm text-on-surface">
                    {pkg.thumbnailConceptIds.map((c, i) => (
                      <li key={i}>
                        <span className="text-on-surface-variant">{c.style}:</span> {c.headlineText}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-on-surface-variant">
                    Render images from the Thumbnail section. Concepts here are text ideas only — no CTR guarantee.
                  </p>
                </Block>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{title}</h4>
      <div className="rounded-lg border border-outline-variant/50 bg-surface-container px-3 py-2">{children}</div>
    </section>
  );
}

function ChipBlock({ title, items }: { title: string; items: string[] }) {
  if (!items || items.length === 0) return null;
  return (
    <section>
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{title}</h4>
        <CopyButton text={items.join(title === "Hashtags" ? " " : ", ")} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((t, i) => (
          <span key={i} className="rounded-full bg-surface-container px-2 py-0.5 text-xs text-on-surface">
            {t}
          </span>
        ))}
      </div>
    </section>
  );
}
