"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Film,
  Loader2,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  ListVideo,
  Clapperboard,
  Tag,
  ImageIcon,
  ListOrdered,
  Scissors,
  Info,
} from "lucide-react";

// ---- types (mirror PostLiveOptimization) -------------------------------
interface Chapter {
  startSec: number;
  timestamp: string;
  title: string;
  topic: string;
  subtopics: string[];
  keywords: string[];
  confidence: number;
  needsReview: boolean;
}
interface Clip {
  type: string;
  startSec: number;
  endSec: number;
  timestamp: string;
  title: string;
  why: string;
  confidence: number;
}
interface TagsIntelligence {
  primary?: string[];
  secondary?: string[];
  longTail?: string[];
  relatedQueries?: string[];
  regional?: string[];
  questionBased?: string[];
  note?: string;
}
interface CurrentMetadata {
  title?: string;
  description?: string;
  tags?: string[];
  channelTitle?: string | null;
  privacyStatus?: string | null;
  thumbnails?: Record<string, { url: string }>;
  stats?: { views: number | null; likes: number | null; comments: number | null };
  access?: { usedOAuth: boolean; channelKey: string | null; notes: string[] };
}
interface Report {
  id: string;
  youtubeVideoId: string;
  videoUrl: string;
  channelKey: string | null;
  durationSec: number | null;
  status: string;
  currentMetadata: CurrentMetadata;
  transcriptSource: string | null;
  transcriptJson: Array<{ startSec: number; endSec: number; text: string }> | null;
  chapters: Chapter[] | null;
  proposedDescription: string | null;
  tagsIntelligence: TagsIntelligence | null;
  thumbnailReview: Record<string, unknown> | null;
  thumbnailConcepts: Array<Record<string, unknown>> | null;
  playlistRecommendation: Record<string, unknown> | null;
  repurposeClips: Clip[] | null;
  analysisNote: string | null;
}
interface ReportListItem {
  id: string;
  youtubeVideoId: string;
  videoUrl: string;
  channelKey: string | null;
  status: string;
  currentMetadata: CurrentMetadata;
  createdAt: string;
}

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard unavailable */
        }
      }}
      className="inline-flex items-center gap-1 rounded-md border border-outline-variant px-2 py-1 text-xs font-medium text-on-surface-variant hover:bg-surface-container"
    >
      {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {label || (done ? "Copied" : "Copy")}
    </button>
  );
}

function Section({
  icon,
  title,
  children,
  copyText,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  copyText?: string;
}) {
  return (
    <section className="rounded-xl border border-outline-variant bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-on-surface">
          {icon}
          {title}
        </h3>
        {copyText ? <CopyButton text={copyText} /> : null}
      </div>
      {children}
    </section>
  );
}

function Chips({ items }: { items?: string[] }) {
  if (!items?.length) return <p className="text-xs text-on-surface-variant">—</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t, i) => (
        <span key={i} className="rounded-full bg-surface-container px-2 py-0.5 text-xs text-on-surface">
          {t}
        </span>
      ))}
    </div>
  );
}

export default function PostLivePage() {
  const [url, setUrl] = useState("");
  const [channelKey, setChannelKey] = useState<"" | "APP" | "MAIN">("");
  const [manualTranscript, setManualTranscript] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [list, setList] = useState<ReportListItem[]>([]);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch("/api/team/content-studio/post-live");
      const json = await res.json();
      if (json?.success) setList(json.data.reports || []);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const analyze = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/team/content-studio/post-live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoUrlOrId: url,
          preferChannelKey: channelKey || undefined,
          manualTranscript: showManual && manualTranscript.trim() ? manualTranscript : undefined,
        }),
      });
      const json = await res.json();
      if (!json?.success) throw new Error(json?.error || "Analysis failed.");
      setReport(json.data.report);
      loadList();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openReport = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/team/content-studio/post-live/${id}`);
      const json = await res.json();
      if (!json?.success) throw new Error(json?.error || "Could not load report.");
      setReport(json.data.report);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const syncPlaylists = async (key: "APP" | "MAIN") => {
    setSyncMsg("Syncing…");
    try {
      const res = await fetch("/api/team/content-studio/post-live/playlists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelKey: key }),
      });
      const json = await res.json();
      setSyncMsg(json?.success ? `Synced ${json.data.synced} playlists from ${key}.` : json?.error || "Sync failed.");
    } catch (e) {
      setSyncMsg((e as Error).message);
    }
  };

  const meta = report?.currentMetadata;
  const fullExport = report
    ? [
        `TITLE (current): ${meta?.title ?? ""}`,
        "",
        "CHAPTERS:",
        ...(report.chapters || []).map((c) => `${c.timestamp} ${c.title}`),
        "",
        "DESCRIPTION:",
        report.proposedDescription || "",
        "",
        "TAGS:",
        (report.tagsIntelligence?.primary || []).concat(report.tagsIntelligence?.secondary || []).join(", "),
      ].join("\n")
    : "";

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-4 flex items-center gap-2">
        <Link href="/team/content-studio" className="text-on-surface-variant hover:text-on-surface">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold text-on-surface">
          <Film className="h-5 w-5 text-primary" />
          Post-Live Optimization
        </h1>
      </div>

      {/* Safety banner */}
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-outline-variant bg-surface-container p-3 text-xs text-on-surface-variant">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          This analyzes an already-published video and gives you recommendations to review and copy.
          It never changes anything on YouTube automatically — you apply edits yourself in YouTube Studio.
          Direct apply can be enabled later with your explicit approval.
        </span>
      </div>

      {/* Import panel */}
      <div className="mb-6 rounded-xl border border-outline-variant bg-surface p-4">
        <label className="mb-1 block text-sm font-medium text-on-surface">YouTube video URL or ID</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=…"
            className="flex-1 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface outline-none focus:border-primary"
          />
          <select
            value={channelKey}
            onChange={(e) => setChannelKey(e.target.value as "" | "APP" | "MAIN")}
            className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          >
            <option value="">Auto channel</option>
            <option value="MAIN">MAIN</option>
            <option value="APP">APP</option>
          </select>
          <button
            onClick={analyze}
            disabled={busy || url.trim().length < 5}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            Analyze
          </button>
        </div>

        <button
          onClick={() => setShowManual((s) => !s)}
          className="mt-2 text-xs font-medium text-primary hover:underline"
        >
          {showManual ? "Hide" : "Paste a transcript manually (optional)"}
        </button>
        {showManual && (
          <textarea
            value={manualTranscript}
            onChange={(e) => setManualTranscript(e.target.value)}
            rows={5}
            placeholder="Paste a transcript. Lines like [12:30] … keep real timings. Otherwise Gemini reads the YouTube URL."
            className="mt-2 w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
          />
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
          <span>Playlist Library:</span>
          <button onClick={() => syncPlaylists("MAIN")} className="rounded-md border border-outline-variant px-2 py-1 hover:bg-surface-container">
            Sync MAIN
          </button>
          <button onClick={() => syncPlaylists("APP")} className="rounded-md border border-outline-variant px-2 py-1 hover:bg-surface-container">
            Sync APP
          </button>
          {syncMsg && <span>{syncMsg}</span>}
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-error-container bg-error-container/40 p-3 text-sm text-error">
          <AlertTriangle className="h-4 w-4" />
          {error}
        </div>
      )}

      {/* Recent reports */}
      {!report && (
        <div className="rounded-xl border border-outline-variant bg-surface p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-on-surface">Recent analyses</h2>
            <button onClick={loadList} className="text-on-surface-variant hover:text-on-surface">
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
          {list.length === 0 ? (
            <p className="text-sm text-on-surface-variant">Nothing yet — paste a video URL above.</p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {list.map((r) => (
                <li key={r.id}>
                  <button onClick={() => openReport(r.id)} className="flex w-full items-center justify-between py-2 text-left hover:bg-surface-container">
                    <span className="truncate text-sm text-on-surface">{r.currentMetadata?.title || r.youtubeVideoId}</span>
                    <span className="ml-2 shrink-0 text-xs text-on-surface-variant">{r.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Report */}
      {report && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <button onClick={() => setReport(null)} className="text-sm text-primary hover:underline">
              ← Back to list
            </button>
            <div className="flex items-center gap-2">
              <CopyButton text={fullExport} label="Copy full package" />
              <a href={report.videoUrl} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">
                Open on YouTube ↗
              </a>
            </div>
          </div>

          {report.analysisNote && (
            <p className="rounded-lg bg-surface-container p-2 text-xs text-on-surface-variant">{report.analysisNote}</p>
          )}

          {/* Current metadata (before) */}
          <Section icon={<Info className="h-4 w-4" />} title="Current video (before)">
            <p className="text-sm font-medium text-on-surface">{meta?.title}</p>
            <p className="mt-1 text-xs text-on-surface-variant">
              {meta?.channelTitle} · {meta?.privacyStatus} ·{" "}
              {meta?.stats?.views != null ? `${meta.stats.views.toLocaleString()} views` : "views n/a"} · transcript:{" "}
              {report.transcriptSource || "none"}
            </p>
            {meta?.access?.notes?.length ? (
              <p className="mt-1 text-xs text-on-surface-variant">Access: {meta.access.notes.join(" ")}</p>
            ) : null}
          </Section>

          {/* Chapters */}
          <Section
            icon={<ListOrdered className="h-4 w-4" />}
            title="Chapters"
            copyText={(report.chapters || []).map((c) => `${c.timestamp} ${c.title}`).join("\n")}
          >
            {report.chapters?.length ? (
              <ul className="space-y-1.5">
                {report.chapters.map((c, i) => (
                  <li key={i} className="text-sm text-on-surface">
                    <span className="font-mono text-xs text-on-surface-variant">{c.timestamp}</span> {c.title}
                    {c.needsReview && (
                      <span className="ml-2 rounded bg-tertiary/20 px-1.5 py-0.5 text-[10px] text-tertiary">
                        review ({c.confidence}%)
                      </span>
                    )}
                    {c.keywords?.length ? (
                      <span className="ml-1 text-xs text-on-surface-variant">· {c.keywords.slice(0, 4).join(", ")}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-on-surface-variant">No chapters (no transcript was available).</p>
            )}
          </Section>

          {/* Description */}
          <Section icon={<Clapperboard className="h-4 w-4" />} title="Description (proposed)" copyText={report.proposedDescription || ""}>
            {report.proposedDescription ? (
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-container p-2 text-xs text-on-surface">
                {report.proposedDescription}
              </pre>
            ) : (
              <p className="text-xs text-on-surface-variant">—</p>
            )}
          </Section>

          {/* Tags intelligence */}
          <Section icon={<Tag className="h-4 w-4" />} title="Tags & search intelligence">
            <div className="space-y-2">
              {(["primary", "secondary", "longTail", "relatedQueries", "regional", "questionBased"] as const).map((k) => (
                <div key={k}>
                  <p className="mb-1 text-xs font-medium capitalize text-on-surface-variant">{k.replace(/([A-Z])/g, " $1")}</p>
                  <Chips items={report.tagsIntelligence?.[k]} />
                </div>
              ))}
              {report.tagsIntelligence?.note && (
                <p className="text-[11px] italic text-on-surface-variant">{report.tagsIntelligence.note}</p>
              )}
            </div>
          </Section>

          {/* Thumbnail */}
          <Section icon={<ImageIcon className="h-4 w-4" />} title="Thumbnail review & concepts">
            {meta?.thumbnails?.high?.url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={meta.thumbnails.high.url} alt="current thumbnail" className="mb-2 w-48 rounded-lg" />
            )}
            {report.thumbnailReview ? (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-container p-2 text-[11px] text-on-surface">
                {JSON.stringify(report.thumbnailReview, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-on-surface-variant">No thumbnail analysis.</p>
            )}
            {report.thumbnailConcepts?.length ? (
              <p className="mt-2 text-xs text-on-surface-variant">{report.thumbnailConcepts.length} improved concepts generated.</p>
            ) : null}
            <p className="mt-1 text-[11px] italic text-on-surface-variant">No CTR or virality is promised.</p>
          </Section>

          {/* Playlist */}
          <Section icon={<ListVideo className="h-4 w-4" />} title="Playlist recommendation">
            {report.playlistRecommendation ? (
              <div className="text-sm text-on-surface">
                {typeof report.playlistRecommendation.title === "string" ? (
                  <>
                    <p className="font-medium">{String(report.playlistRecommendation.title)}</p>
                    <p className="text-xs text-on-surface-variant">{String(report.playlistRecommendation.reason || "")}</p>
                    {report.playlistRecommendation.belongsToChannel ? (
                      <p className="mt-1 text-[11px] text-tertiary">✓ belongs to the connected {report.channelKey} channel</p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs text-on-surface-variant">{String(report.playlistRecommendation.note || "No match.")}</p>
                )}
              </div>
            ) : (
              <p className="text-xs text-on-surface-variant">Sync the Playlist Library (own channel) to get a recommendation.</p>
            )}
          </Section>

          {/* Repurpose clips */}
          <Section icon={<Scissors className="h-4 w-4" />} title="Repurposing clips">
            {report.repurposeClips?.length ? (
              <ul className="space-y-1.5">
                {report.repurposeClips.map((c, i) => (
                  <li key={i} className="text-sm text-on-surface">
                    <span className="rounded bg-surface-container px-1.5 py-0.5 text-[10px] text-on-surface-variant">{c.type}</span>{" "}
                    <span className="font-mono text-xs text-on-surface-variant">{c.timestamp}</span> {c.title}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-on-surface-variant">No clips (no transcript was available).</p>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
