"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Sparkles, ArrowLeft, Wand2, Loader2 } from "lucide-react";

interface FormatOption {
  value: string;
  label: string;
  platform: string;
}
const DEFAULT_FORMAT: FormatOption = {
  value: "YOUTUBE_VIDEO",
  label: "YouTube long-form video",
  platform: "YOUTUBE",
};
const FORMATS: FormatOption[] = [
  { value: "YOUTUBE_VIDEO", label: "YouTube long-form video", platform: "YOUTUBE" },
  { value: "YOUTUBE_SHORT", label: "YouTube Short", platform: "YOUTUBE" },
  { value: "INSTAGRAM_REEL", label: "Instagram Reel", platform: "INSTAGRAM" },
  { value: "MOTIVATIONAL_VIDEO", label: "Motivational video", platform: "YOUTUBE" },
  { value: "BATCH_LAUNCH", label: "Batch / course launch campaign", platform: "YOUTUBE" },
  { value: "LECTURE", label: "Lecture announcement", platform: "YOUTUBE" },
  { value: "CINEMATIC_PROMO", label: "Advertisement / promo", platform: "YOUTUBE" },
  { value: "SLIDE_DECK", label: "Slide deck", platform: "APP" },
];

const LANGUAGES = [
  { value: "hinglish", label: "Hinglish (English script)" },
  { value: "hi", label: "Hindi" },
  { value: "en", label: "English" },
];

const EXAMPLES = [
  "Create a NEET motivational video about never giving up before the exam",
  "Create a promotional campaign for a new NEET 2027 dropper batch",
  "Create a lecture announcement for tomorrow's Thermodynamics class",
  "Create a YouTube long-form video explaining Newton's Laws for Class 11",
  "Create an Instagram Reel on a quick Biology mnemonic",
  "Create a teacher introduction video for a new Physics faculty",
];

export default function CreateContentPage() {
  const router = useRouter();
  const [idea, setIdea] = useState("");
  const [objective, setObjective] = useState("");
  const [audience, setAudience] = useState("NEET UG students");
  const [format, setFormat] = useState(DEFAULT_FORMAT.value);
  const [language, setLanguage] = useState("hinglish");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = idea.trim();
    if (trimmed.length < 4) {
      setError("Tell me a bit more about what you want to create.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const chosen = FORMATS.find((f) => f.value === format) ?? DEFAULT_FORMAT;
      const title = trimmed.length > 90 ? `${trimmed.slice(0, 87)}…` : trimmed;

      const createRes = await fetch("/api/team/content-studio/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description: referenceUrl ? `Reference: ${referenceUrl}` : undefined,
          type: chosen.value,
          topic: trimmed,
          targetAudience: audience || undefined,
          platform: chosen.platform,
          objective: objective || undefined,
          language,
        }),
      });
      const createJson = await createRes.json();
      if (!createRes.ok || !createJson.success) {
        throw new Error(createJson.error || "Failed to create the project.");
      }
      const projectId = createJson.data.project.id as string;

      // Kick off the full package generation in the background.
      const genRes = await fetch(`/api/team/content-studio/projects/${projectId}/package`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      // Even if kickoff returns non-2xx, the dashboard lets the user retry.
      await genRes.json().catch(() => undefined);

      router.push(`/team/content-studio/projects/${projectId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <div>
        <Link
          href="/team/content-studio"
          className="inline-flex items-center gap-1.5 text-sm text-on-surface-variant hover:text-on-surface"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Studio
        </Link>
        <div className="mt-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
          <Sparkles className="h-4 w-4" />
          Atomic Content Studio
        </div>
        <h1 className="mt-1 text-2xl font-bold text-on-surface">Create new content</h1>
        <p className="text-sm text-on-surface-variant">
          Describe your idea in one line. The Studio builds a complete content package — strategy,
          research, script, voiceover, visuals, music, thumbnail, SEO, social and publishing — for
          you to review, edit and approve.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-error/30 bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-on-surface">
            What do you want to create?
          </label>
          <textarea
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            rows={3}
            autoFocus
            placeholder="e.g. Create a NEET motivational video about staying consistent in the last 60 days"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => setIdea(ex)}
                className="rounded-full border border-outline-variant/60 bg-surface-container-low px-2.5 py-1 text-[11px] text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
              >
                {ex.length > 46 ? `${ex.slice(0, 44)}…` : ex}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-on-surface">Content format</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-on-surface">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-on-surface">Target audience</label>
            <input
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              placeholder="NEET UG students"
              className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-on-surface">
              Content objective <span className="text-on-surface-variant">(optional)</span>
            </label>
            <input
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="e.g. Drive batch enrolments / boost motivation"
              className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-on-surface">
            Reference URL <span className="text-on-surface-variant">(optional)</span>
          </label>
          <input
            value={referenceUrl}
            onChange={(e) => setReferenceUrl(e.target.value)}
            placeholder="A competitor video, article or past video link"
            className="w-full rounded-lg border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>

        <div className="flex items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary/90 disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Building your package…
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4" />
                Generate content package
              </>
            )}
          </button>
          <span className="text-xs text-on-surface-variant">
            Text &amp; concepts generate automatically. Audio, video &amp; images stay one-click,
            on-demand.
          </span>
        </div>
      </form>
    </div>
  );
}
