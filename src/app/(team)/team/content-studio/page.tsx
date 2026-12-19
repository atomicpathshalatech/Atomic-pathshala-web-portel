"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Plus,
  Sparkles,
  Sliders,
  FolderKanban,
  RefreshCw,
  AlertCircle,
  Clock,
  RotateCcw,
  XCircle,
  ArrowRight,
  Lightbulb,
  TrendingUp,
  Rocket,
  Pencil,
  Image as ImageIcon,
  BarChart3,
  Film,
} from "lucide-react";

interface ProjectItem {
  id: string;
  title: string;
  type: string;
  status: string;
  topic?: string | null;
  updatedAt: string;
  _count: { scripts: number; assets: number; jobs: number };
}

interface AssetItem {
  id: string;
  title: string | null;
  assetType: string;
  publicUrl: string | null;
  createdAt: string;
  project?: { id: string; title: string } | null;
}

interface IdeaItem {
  id: string;
  title: string;
  topic: string;
  source: string;
  status: string;
}

interface JobItem {
  id: string;
  taskType: string;
  status: string;
  progress: number;
  errorMessage: string | null;
  createdAt: string;
}

interface ModalityReadiness {
  modality: string;
  configured: boolean;
}
interface StudioReadiness {
  textReady: boolean;
  unconfiguredModalities: string[];
  modalities: ModalityReadiness[];
}

const PUBLISHED = new Set(["PUBLISHED"]);
const DONE = new Set(["PUBLISHED", "ARCHIVED"]);

export default function ContentStudioHome() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [activeJobs, setActiveJobs] = useState<JobItem[]>([]);
  const [failedJobs, setFailedJobs] = useState<JobItem[]>([]);
  const [readiness, setReadiness] = useState<StudioReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/team/content-studio/overview");
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to load Content Studio");
      const d = json.data;
      setProjects(d.recentProjects || []);
      setAssets(d.recentAssets || []);
      setIdeas(d.savedIdeas || []);
      setActiveJobs(d.activeJobs || []);
      setFailedJobs(d.failedJobs || []);
      setReadiness(d.readiness || null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load Content Studio");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleJobAction = async (jobId: string, action: "retry" | "cancel") => {
    try {
      const res = await fetch(`/api/team/content-studio/jobs/${jobId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (res.ok) await loadOverview();
    } catch (e) {
      console.error(e);
    }
  };

  const published = projects.filter((p) => PUBLISHED.has(p.status));
  const editing = projects.filter((p) => !DONE.has(p.status));

  return (
    <div className="space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="h-4 w-4" />
            Atomic Content Studio
          </div>
          <h1 className="mt-1 text-2xl font-bold text-on-surface">Your AI content workspace</h1>
          <p className="text-sm text-on-surface-variant">
            One idea in — a complete, production-ready content package out.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={loadOverview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link
            href="/team/content-studio/providers"
            className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container"
          >
            <Sliders className="h-4 w-4" />
            AI Router
          </Link>
          <Link
            href="/team/content-studio/create"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            Create New Content
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-error/30 bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </div>
      )}

      {/* Provider readiness */}
      {readiness && !readiness.textReady && (
        <div className="rounded-lg border border-error/40 bg-error-container px-4 py-3 text-sm text-on-error-container">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">No text AI provider is configured.</p>
              <p className="mt-0.5">
                The Studio needs at least one text provider (Gemini, OpenAI, Grok, Groq or Claude).
                Set an API key, then open{" "}
                <Link href="/team/content-studio/providers" className="font-medium underline">
                  AI Router
                </Link>{" "}
                to verify.
              </p>
            </div>
          </div>
        </div>
      )}
      {readiness && readiness.textReady && readiness.unconfiguredModalities.length > 0 && (
        <div className="rounded-lg border border-outline-variant/60 bg-surface-container-low px-4 py-3 text-sm text-on-surface-variant">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-secondary" />
            <div>
              <span className="font-medium text-on-surface">Some modules aren&apos;t configured yet:</span>{" "}
              {readiness.unconfiguredModalities.join(", ")}. Add the matching API keys (see{" "}
              <code className="rounded bg-surface-container-high px-1 py-0.5 text-[11px]">.env.example</code>) or
              check the{" "}
              <Link href="/team/content-studio/providers" className="font-medium text-primary underline">
                AI Router
              </Link>
              .
            </div>
          </div>
        </div>
      )}

      {/* 7-card workspace */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {/* A. Create New Content */}
        <Link
          href="/team/content-studio/create"
          className="group flex flex-col justify-between rounded-xl border border-primary/30 bg-primary/5 p-5 transition hover:border-primary/60"
        >
          <div>
            <div className="flex items-center gap-2 text-primary">
              <div className="rounded-lg bg-primary/15 p-2">
                <Rocket className="h-5 w-5" />
              </div>
              <span className="font-semibold text-on-surface">Create New Content</span>
            </div>
            <p className="mt-2 text-sm text-on-surface-variant">
              Start from one line. Get strategy, script, voice, visuals, thumbnail, SEO and social — all
              at once.
            </p>
          </div>
          <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
            Start creating <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </span>
        </Link>

        {/* B. Trending Opportunities */}
        <CardShell
          icon={<TrendingUp className="h-5 w-5" />}
          title="Trending Opportunities"
          href="/team/content-studio/research"
          hrefLabel="Open research"
        >
          {ideas.length === 0 ? (
            <EmptyHint>No saved ideas yet. Run research to discover topics.</EmptyHint>
          ) : (
            <ul className="space-y-1.5">
              {ideas.slice(0, 4).map((i) => (
                <li key={i.id} className="flex items-center gap-1.5 text-sm text-on-surface">
                  <Lightbulb className="h-3.5 w-3.5 shrink-0 text-secondary" />
                  <span className="truncate">{i.title || i.topic}</span>
                </li>
              ))}
            </ul>
          )}
        </CardShell>

        {/* C. My Projects */}
        <CardShell
          icon={<FolderKanban className="h-5 w-5" />}
          title="My Projects"
          href="/team/content-studio/projects"
          hrefLabel="View all projects"
          badge={`${projects.length}`}
        >
          {projects.length === 0 ? (
            <EmptyHint>No projects yet.</EmptyHint>
          ) : (
            <ul className="space-y-1.5">
              {projects.slice(0, 4).map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/team/content-studio/projects/${p.id}`}
                    className="flex items-center justify-between gap-2 text-sm text-on-surface hover:text-primary"
                  >
                    <span className="truncate">{p.title}</span>
                    <span className="shrink-0 text-[11px] text-on-surface-variant">
                      {p.status.replace(/_/g, " ")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardShell>

        {/* D. Continue Editing */}
        <CardShell
          icon={<Pencil className="h-5 w-5" />}
          title="Continue Editing"
          badge={`${editing.length}`}
        >
          {editing.length === 0 ? (
            <EmptyHint>Nothing in progress.</EmptyHint>
          ) : (
            <ul className="space-y-1.5">
              {editing.slice(0, 4).map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/team/content-studio/projects/${p.id}`}
                    className="flex items-center justify-between gap-2 text-sm text-on-surface hover:text-primary"
                  >
                    <span className="truncate">{p.title}</span>
                    <span className="shrink-0 text-[11px] text-on-surface-variant">
                      {new Date(p.updatedAt).toLocaleDateString()}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardShell>

        {/* E. Published Content */}
        <CardShell
          icon={<Rocket className="h-5 w-5" />}
          title="Published Content"
          badge={`${published.length}`}
        >
          {published.length === 0 ? (
            <EmptyHint>No published content yet.</EmptyHint>
          ) : (
            <ul className="space-y-1.5">
              {published.slice(0, 4).map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/team/content-studio/projects/${p.id}`}
                    className="truncate text-sm text-on-surface hover:text-primary"
                  >
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardShell>

        {/* F. Content Performance */}
        <CardShell
          icon={<BarChart3 className="h-5 w-5" />}
          title="Content Performance"
          href="/team/content-studio/analytics"
          hrefLabel="Open analytics"
        >
          <EmptyHint>Track reach, retention and what to make next with Analytics AI.</EmptyHint>
        </CardShell>

        {/* Post-Live Optimization */}
        <CardShell
          icon={<Film className="h-5 w-5" />}
          title="Post-Live Optimization"
          href="/team/content-studio/post-live"
          hrefLabel="Open post-live"
        >
          <EmptyHint>
            Turn a finished live class into chapters, a description, tags, a thumbnail review and
            repurposing clips — preview &amp; copy, no auto-changes to YouTube.
          </EmptyHint>
        </CardShell>

        {/* Creative Studio — thumbnail, image refinement, presenter, animation, reference */}
        <CardShell
          icon={<Sparkles className="h-5 w-5" />}
          title="Creative Studio"
          href="/team/content-studio/creative"
          hrefLabel="Open Creative Studio"
        >
          <EmptyHint>
            Thumbnails, image refinement, presenter clips, educational animations and
            reference-video briefs — one creative home, brand-consistent.
          </EmptyHint>
        </CardShell>

        {/* G. Saved Brand Assets */}
        <CardShell
          icon={<ImageIcon className="h-5 w-5" />}
          title="Saved Brand Assets"
          href="/team/content-studio/assets"
          hrefLabel="Open asset library"
        >
          {assets.length === 0 ? (
            <EmptyHint>No saved assets yet.</EmptyHint>
          ) : (
            <ul className="space-y-1.5">
              {assets.slice(0, 4).map((a) => (
                <li key={a.id} className="truncate text-sm text-on-surface">
                  {a.title || a.assetType}
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/team/content-studio/voice"
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Creator Voice (clone &amp; test) <ArrowRight className="h-3 w-3" />
          </Link>
          <Link
            href="/team/content-studio/authenticity"
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Brand voice &amp; style profiles <ArrowRight className="h-3 w-3" />
          </Link>
        </CardShell>
      </div>

      {/* Jobs panel */}
      {(activeJobs.length > 0 || failedJobs.length > 0) && (
        <div className="rounded-xl border border-outline-variant/60 bg-surface p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-on-surface">
            <Clock className="h-4 w-4 text-secondary" />
            Generation queue
          </h2>
          <div className="space-y-2">
            {activeJobs.map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-on-surface">{j.taskType.replace(/_/g, " ")}</span>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-container-high">
                    <div className="h-full bg-primary" style={{ width: `${j.progress}%` }} />
                  </div>
                  <span className="text-xs text-on-surface-variant">{j.progress}%</span>
                </div>
              </div>
            ))}
            {failedJobs.map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-1.5 text-error">
                  <XCircle className="h-3.5 w-3.5" />
                  {j.taskType.replace(/_/g, " ")}
                </span>
                <button
                  onClick={() => handleJobAction(j.id, "retry")}
                  className="inline-flex items-center gap-1 rounded border border-outline-variant bg-surface px-2 py-0.5 text-xs text-on-surface hover:bg-surface-container"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function CardShell({
  icon,
  title,
  href,
  hrefLabel,
  badge,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  href?: string;
  hrefLabel?: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-outline-variant/60 bg-surface p-5">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-surface-container-high p-2 text-secondary">{icon}</div>
          <span className="font-semibold text-on-surface">{title}</span>
        </div>
        {badge && (
          <span className="rounded-full bg-surface-container-high px-2 py-0.5 text-xs font-medium text-on-surface-variant">
            {badge}
          </span>
        )}
      </div>
      <div className="flex-1">{children}</div>
      {href && hrefLabel && (
        <Link
          href={href}
          className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          {hrefLabel} <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-on-surface-variant">{children}</p>;
}
