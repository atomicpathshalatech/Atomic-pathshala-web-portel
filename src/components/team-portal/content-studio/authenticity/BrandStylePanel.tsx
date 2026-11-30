"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Palette, Save, Plus } from "lucide-react";
import type { BrandStyleProfileRow } from "./client-types";

interface BrandStylePanelProps {
  profiles: BrandStyleProfileRow[];
  onProfilesChanged: (profiles: BrandStyleProfileRow[]) => void;
}

export function BrandStylePanel({ profiles, onProfilesChanged }: BrandStylePanelProps) {
  const [selectedId, setSelectedId] = useState<string>(profiles[0]?.id ?? "");
  const active = profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null;

  const [brandName, setBrandName] = useState(active?.brandName ?? "Atomic Pathshala");
  const [tagline, setTagline] = useState(active?.tagline ?? "Learn • Explore • Excel");
  const [audienceCsv, setAudienceCsv] = useState((active?.audience ?? []).join(", "));
  const [subjectsCsv, setSubjectsCsv] = useState((active?.subjects ?? []).join(", "));
  const [toneRulesText, setToneRulesText] = useState((active?.toneRules ?? []).join("\n"));
  const [avoidedCsv, setAvoidedCsv] = useState((active?.avoidedPhrases ?? []).join(", "));
  const [preferredCsv, setPreferredCsv] = useState((active?.preferredTerms ?? []).join(", "));
  const [saving, setSaving] = useState(false);

  const selectBrand = (b: BrandStyleProfileRow) => {
    setSelectedId(b.id);
    setBrandName(b.brandName);
    setTagline(b.tagline || "");
    setAudienceCsv(b.audience.join(", "));
    setSubjectsCsv(b.subjects.join(", "));
    setToneRulesText(b.toneRules.join("\n"));
    setAvoidedCsv(b.avoidedPhrases.join(", "));
    setPreferredCsv(b.preferredTerms.join(", "));
  };

  const handleSave = async () => {
    if (!active) return;
    setSaving(true);
    try {
      const csv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
      const res = await fetch(`/api/team/content-studio/authenticity/brand-profiles/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName,
          tagline,
          audience: csv(audienceCsv),
          subjects: csv(subjectsCsv),
          toneRules: toneRulesText.split("\n").map((x) => x.trim()).filter(Boolean),
          avoidedPhrases: csv(avoidedCsv),
          preferredTerms: csv(preferredCsv),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Save failed");
      onProfilesChanged(profiles.map((p) => (p.id === active.id ? json.data : p)));
      toast.success("Brand Style profile updated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCustom = async () => {
    try {
      const res = await fetch("/api/team/content-studio/authenticity/brand-profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName: "Atomic Pathshala – Campaign Preset",
          tagline: "Learn • Explore • Excel",
          audience: ["NEET UG students", "NEET 2027 aspirants", "Class 11", "Class 12"],
          subjects: ["Chemistry", "Physics", "Biology"],
          subjectColors: { Chemistry: "#16a34a", Physics: "#0284c7", Biology: "#9333ea" },
          toneRules: ["Direct, student-focused, educational"],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Create failed");
      onProfilesChanged([...profiles, json.data]);
      selectBrand(json.data);
      toast.success("Created new Brand Style preset");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const subjectColors = (active?.subjectColors || {
    Chemistry: "#16a34a",
    Physics: "#0284c7",
    Biology: "#9333ea",
  }) as Record<string, string>;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <Palette className="w-4 h-4 text-[#0050cb]" />
            Brand Style Memory
          </h3>
          <button
            type="button"
            onClick={handleCreateCustom}
            className="inline-flex items-center gap-1 rounded-lg bg-[#0050cb] text-white px-2.5 py-1 text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            Preset
          </button>
        </div>

        <div className="space-y-2">
          {profiles.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => selectBrand(b)}
              className={`w-full text-left rounded-lg border p-3 transition ${
                active?.id === b.id
                  ? "border-[#0050cb] bg-blue-50/50 dark:bg-blue-950/20"
                  : "border-slate-200 dark:border-slate-800"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">{b.brandName}</span>
                {b.isDefault && (
                  <span className="text-[10px] bg-[#0050cb]/10 text-[#0050cb] px-1.5 py-0.5 rounded font-medium">
                    Primary Brand
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{b.tagline}</div>
            </button>
          ))}
        </div>

        {/* Subject Color Swatches */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="text-xs font-semibold">Subject Color References</div>
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(subjectColors).map(([sub, hex]) => (
              <div key={sub} className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-center">
                <div className="w-6 h-6 rounded-full mx-auto mb-1" style={{ backgroundColor: hex }} />
                <div className="text-[11px] font-semibold">{sub}</div>
                <div className="text-[10px] text-slate-400">{hex}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
          <h3 className="text-sm font-semibold">Brand Guidelines &amp; Visual Memory</h3>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0050cb] text-white px-3 py-1.5 text-xs font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "Saving..." : "Save Brand Style"}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Brand Name</label>
            <input
              type="text"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Tagline</label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-500 mb-1">Target Audience</label>
          <input
            type="text"
            value={audienceCsv}
            onChange={(e) => setAudienceCsv(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-500 mb-1">Core Subjects &amp; Focus Areas</label>
          <input
            type="text"
            value={subjectsCsv}
            onChange={(e) => setSubjectsCsv(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-500 mb-1">Brand Tone Rules (one per line)</label>
          <textarea
            rows={4}
            value={toneRulesText}
            onChange={(e) => setToneRulesText(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Preferred Brand Terms</label>
            <textarea
              rows={2}
              value={preferredCsv}
              onChange={(e) => setPreferredCsv(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Avoided Generic Phrases</label>
            <textarea
              rows={2}
              value={avoidedCsv}
              onChange={(e) => setAvoidedCsv(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
