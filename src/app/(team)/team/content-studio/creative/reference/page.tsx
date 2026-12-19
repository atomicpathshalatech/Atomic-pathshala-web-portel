"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Film, Loader2, ArrowLeft, Copy, Check, AlertCircle } from "lucide-react";

interface Analysis {
  sceneComposition?: string;
  cameraMovements?: string;
  editingRhythm?: string;
  transitionStyles?: string;
  textPlacement?: string;
  visualStructure?: string;
  audioStyle?: string;
}
interface Angle {
  title: string;
  hook: string;
  why: string;
}
interface Brief {
  id: string;
  sourceType: string;
  sourceUrl?: string | null;
  sourceLabel?: string | null;
  status: string;
  analysisJson?: Analysis | null;
  productionBrief?: string | null;
  originalAngles?: Angle[] | null;
  analysisNote?: string | null;
  createdAt?: string;
}

const ANALYSIS_FIELDS: Array<{ k: keyof Analysis; label: string }> = [
  { k: "sceneComposition", label: "Scene composition" },
  { k: "cameraMovements", label: "Camera movements" },
  { k: "editingRhythm", label: "Editing rhythm" },
  { k: "transitionStyles", label: "Transition styles" },
  { k: "textPlacement", label: "Text placement" },
  { k: "visualStructure", label: "Visual structure" },
  { k: "audioStyle", label: "Audio style" },
];

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="inline-flex items-center gap-1 rounded-md border border-outline-variant px-2 py-1 text-xs text-on-surface-variant hover:bg-surface-container"
    >
      {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

export default function ReferenceBriefPage() {
  const [sourceType, setSourceType] = useState<"URL" | "MANUAL">("URL");
  const [sourceUrl, setSourceUrl] = useState("");
  const [manualNotes, setManualNotes] = useState("");
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [recent, setRecent] = useState<Brief[]>([]);

  const loadRecent = async () => {
    try {
      const res = await fetch("/api/team/content-studio/creative/reference");
      const json = await res.json();
      if (res.ok && json.success) setRecent(json.data.briefs || []);
    } catch {
      /* non-fatal */
    }
  };
  useEffect(() => {
    loadRecent();
  }, []);

  const analyze = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/team/content-studio/creative/reference", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType,
          sourceUrl: sourceType === "URL" ? sourceUrl.trim() : undefined,
          manualNotes: sourceType === "MANUAL" ? manualNotes.trim() : undefined,
          topic: topic.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Analysis failed");
      setBrief(json.data.brief);
      loadRecent();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(false);
    }
  };

  const openBrief = async (id: string) => {
    setErr(null);
    try {
      const res = await fetch(`/api/team/content-studio/creative/reference/${id}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Could not load brief");
      setBrief(json.data.brief);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load brief");
    }
  };

  const fullText = brief
    ? [
        `PRODUCTION BRIEF (inspired by reference technique)`,
        brief.productionBrief || "",
        "",
        "TECHNIQUE ANALYSIS",
        ...ANALYSIS_FIELDS.map((f) => `- ${f.label}: ${brief.analysisJson?.[f.k] || "—"}`),
        "",
        "ORIGINAL ANGLES",
        ...(brief.originalAngles || []).map((a) => `- ${a.title}: ${a.hook} (${a.why})`),
      ].join("\n")
    : "";

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/team/content-studio/creative" className="inline-flex items-center gap-1 text-on-surface-variant hover:text-primary">
          <ArrowLeft className="h-4 w-4" /> Creative Studio
        </Link>
      </div>

      <div className="mb-5 flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
          <Film className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-on-surface">Reference → Original Brief</h1>
          <p className="mt-1 text-sm text-on-surface-variant">
            Studies a reference video&apos;s technique and produces an original Atomic Pathshala
            production brief. It never copies the script, on-screen text, music, logos or the other
            creator&apos;s identity — technique only.
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-outline-variant bg-surface p-4">
        <div className="mb-3 flex gap-2">
          {(["URL", "MANUAL"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setSourceType(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                sourceType === t ? "bg-primary text-on-primary" : "bg-surface-container text-on-surface-variant"
              }`}
            >
              {t === "URL" ? "Reference URL" : "Paste description"}
            </button>
          ))}
        </div>

        {sourceType === "URL" ? (
          <input
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=…  (public / accessible video)"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          />
        ) : (
          <textarea
            value={manualNotes}
            onChange={(e) => setManualNotes(e.target.value)}
            rows={4}
            placeholder="Describe the reference video's style — pacing, shots, transitions, on-screen text style, audio feel…"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          />
        )}

        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Our planned topic (optional) — e.g. GOC basics for NEET 2027"
          className="mt-2 w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
        />

        <button
          onClick={analyze}
          disabled={busy || (sourceType === "URL" ? !sourceUrl.trim() : manualNotes.trim().length < 20)}
          className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
          {busy ? "Analyzing…" : "Analyze & build brief"}
        </button>

        {err && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-error">
            <AlertCircle className="h-3.5 w-3.5" /> {err}
          </p>
        )}
      </div>

      {brief && (
        <div className="mt-5 rounded-xl border border-outline-variant bg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-on-surface">
              Brief {brief.status === "READY" ? "" : `(${brief.status})`}
            </h2>
            {brief.status === "READY" && fullText.trim() && <CopyButton text={fullText} />}
          </div>

          {brief.status === "FAILED" ? (
            <p className="flex items-center gap-1.5 text-sm text-error">
              <AlertCircle className="h-4 w-4" /> {brief.analysisNote || "Analysis failed."}
            </p>
          ) : (
            <>
              {brief.productionBrief && (
                <div className="mb-4">
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                    Original production brief
                  </h3>
                  <p className="whitespace-pre-wrap text-sm text-on-surface">{brief.productionBrief}</p>
                </div>
              )}
              <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ANALYSIS_FIELDS.map((f) =>
                  brief.analysisJson?.[f.k] ? (
                    <div key={f.k} className="rounded-lg bg-surface-container p-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
                        {f.label}
                      </div>
                      <div className="mt-0.5 text-xs text-on-surface">{brief.analysisJson[f.k]}</div>
                    </div>
                  ) : null
                )}
              </div>
              {(brief.originalAngles || []).length > 0 && (
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                    Original angles
                  </h3>
                  <ul className="space-y-1.5">
                    {(brief.originalAngles || []).map((a, i) => (
                      <li key={i} className="rounded-lg bg-surface-container p-2.5 text-xs text-on-surface">
                        <span className="font-semibold">{a.title}</span> — {a.hook}{" "}
                        <span className="text-on-surface-variant">({a.why})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {brief.analysisNote && (
                <p className="mt-3 text-[11px] italic text-on-surface-variant">{brief.analysisNote}</p>
              )}
            </>
          )}
        </div>
      )}

      {recent.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-on-surface">Recent analyses</h2>
          <ul className="space-y-1.5">
            {recent.map((b) => (
              <li key={b.id}>
                <button
                  onClick={() => openBrief(b.id)}
                  className="flex w-full items-center justify-between rounded-lg border border-outline-variant bg-surface px-3 py-2 text-left text-xs hover:border-primary"
                >
                  <span className="truncate text-on-surface">{b.sourceLabel || b.sourceUrl || "Pasted description"}</span>
                  <span className="ml-2 shrink-0 text-on-surface-variant">{b.status}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
