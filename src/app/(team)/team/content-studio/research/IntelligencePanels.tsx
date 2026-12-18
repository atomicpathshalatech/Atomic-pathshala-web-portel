"use client";

import React, { useState } from "react";
import { Loader2, Search, MapPin, Sparkles } from "lucide-react";

const CATEGORIES = ["NEET", "JEE", "BOARDS", "MOTIVATIONAL", "EDUCATIONAL_NEWS"] as const;
type Category = (typeof CATEGORIES)[number];

const REGIONS = [
  { key: "INDIA", label: "India (national)" },
  { key: "UP", label: "Uttar Pradesh" },
  { key: "BIHAR", label: "Bihar" },
  { key: "RAJASTHAN", label: "Rajasthan" },
  { key: "MP", label: "Madhya Pradesh" },
  { key: "MAHARASHTRA", label: "Maharashtra" },
];

interface IntentResult {
  primaryIntents: Array<{ query: string; why: string; evidence?: string }>;
  questions: Array<{ question: string; evidence?: string }>;
  nextTopics: Array<{ topic: string; why: string }>;
  ownVideosToRecommend: Array<{ videoId: string; title: string; url: string; why: string }>;
  evidence: { suggestions: string[]; limitations: string[] };
}

interface RegionalResult {
  languagePreferences: Array<{ label: string; note: string; classification: string }>;
  searchPhrases: Array<{ phrase: string; classification: string; evidence?: string }>;
  contentGaps: Array<{ gap: string; classification: string }>;
  observedVsEstimate: { observed: string[]; estimate: string[]; suggestion: string[] };
  evidence: { suggestions: string[]; limitations: string[] };
}

function ClassBadge({ c }: { c: string }) {
  const style =
    c === "OBSERVED"
      ? "bg-tertiary/15 text-tertiary"
      : c === "ESTIMATE"
        ? "bg-primary/10 text-primary"
        : "bg-surface-container text-on-surface-variant";
  return <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ${style}`}>{c}</span>;
}

function Limitations({ items }: { items: string[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="rounded-lg border border-outline-variant/50 bg-surface-container px-3 py-2 text-xs text-on-surface-variant">
      <span className="font-semibold">Honest limitations:</span>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {items.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

export function SearchIntentPanel() {
  const [topic, setTopic] = useState("");
  const [category, setCategory] = useState<Category>("NEET");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<IntentResult | null>(null);

  const run = async () => {
    if (topic.trim().length < 2) return;
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/team/content-studio/search-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, category }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error || "Failed");
      setRes(json.data.result);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-xs font-semibold text-on-surface-variant">Topic</label>
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Chemical Bonding NEET"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          onClick={run}
          disabled={loading || topic.trim().length < 2}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary hover:bg-primary/90 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Analyze intent
        </button>
      </div>

      <p className="text-xs text-on-surface-variant">
        Uses real public YouTube search suggestions + recent videos. These are phrasing signals, not
        search volumes — we never invent numbers.
      </p>

      {err && <div className="rounded-lg bg-error-container px-3 py-2 text-sm text-on-error-container">{err}</div>}

      {res && (
        <div className="space-y-4">
          <Section title="What students are searching (and why)">
            <ul className="space-y-1.5 text-sm text-on-surface">
              {res.primaryIntents.map((it, i) => (
                <li key={i}>
                  <span className="font-medium">{it.query}</span>
                  <span className="text-on-surface-variant"> — {it.why}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Questions they want answered">
            <ul className="list-disc space-y-1 pl-5 text-sm text-on-surface">
              {res.questions.map((q, i) => (
                <li key={i}>{q.question}</li>
              ))}
            </ul>
          </Section>
          <Section title="Likely to watch next">
            <ul className="list-disc space-y-1 pl-5 text-sm text-on-surface">
              {res.nextTopics.map((t, i) => (
                <li key={i}>
                  <span className="font-medium">{t.topic}</span> — <span className="text-on-surface-variant">{t.why}</span>
                </li>
              ))}
            </ul>
          </Section>
          {res.ownVideosToRecommend.length > 0 && (
            <Section title="Recommend from our OWN channel next">
              <ul className="space-y-1 text-sm">
                {res.ownVideosToRecommend.map((v, i) => (
                  <li key={i}>
                    <a href={v.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      {v.title}
                    </a>
                    <span className="text-on-surface-variant"> — {v.why}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {res.evidence.suggestions.length > 0 && (
            <Section title="Real search suggestions used">
              <div className="flex flex-wrap gap-1.5">
                {res.evidence.suggestions.map((s, i) => (
                  <span key={i} className="rounded-full bg-surface-container px-2 py-0.5 text-xs text-on-surface">
                    {s}
                  </span>
                ))}
              </div>
            </Section>
          )}
          <Limitations items={res.evidence.limitations} />
        </div>
      )}
    </div>
  );
}

export function RegionalPanel() {
  const [region, setRegion] = useState("UP");
  const [category, setCategory] = useState<Category>("NEET");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<RegionalResult | null>(null);

  const run = async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/team/content-studio/regional", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ region, category }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error || "Failed");
      setRes(json.data.result);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <select
          value={region}
          onChange={(e) => setRegion(e.target.value)}
          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
        >
          {REGIONS.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          onClick={run}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary hover:bg-primary/90 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
          Analyze region
        </button>
      </div>

      <p className="text-xs text-on-surface-variant">
        No access to private or region-level search-volume data. Every item is tagged{" "}
        <ClassBadge c="OBSERVED" /> <ClassBadge c="ESTIMATE" /> <ClassBadge c="SUGGESTION" /> so you can tell
        evidence from inference.
      </p>

      {err && <div className="rounded-lg bg-error-container px-3 py-2 text-sm text-on-error-container">{err}</div>}

      {res && (
        <div className="space-y-4">
          <Section title="Language preferences">
            <ul className="space-y-1.5 text-sm text-on-surface">
              {res.languagePreferences.map((l, i) => (
                <li key={i} className="flex items-start gap-2">
                  <ClassBadge c={l.classification} />
                  <span>
                    <span className="font-medium">{l.label}</span>
                    <span className="text-on-surface-variant"> — {l.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Search phrases">
            <ul className="space-y-1.5 text-sm text-on-surface">
              {res.searchPhrases.map((p, i) => (
                <li key={i} className="flex items-start gap-2">
                  <ClassBadge c={p.classification} />
                  <span>{p.phrase}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Content gaps">
            <ul className="space-y-1.5 text-sm text-on-surface">
              {res.contentGaps.map((g, i) => (
                <li key={i} className="flex items-start gap-2">
                  <ClassBadge c={g.classification} />
                  <span>{g.gap}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Limitations items={res.evidence.limitations} />
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
        <Sparkles className="h-3.5 w-3.5 text-primary" />
        {title}
      </h4>
      <div className="rounded-lg border border-outline-variant/50 bg-surface px-3 py-2.5">{children}</div>
    </section>
  );
}
