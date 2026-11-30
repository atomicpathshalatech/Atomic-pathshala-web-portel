"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Mic2, Plus, Sparkles, Play, RotateCcw, Trash2, Save, RefreshCw } from "lucide-react";
import { OUTPUT_LANGUAGES } from "@/lib/ai-studio/authenticity/types";
import type { CreatorVoiceProfileRow } from "./client-types";

interface CreatorVoicePanelProps {
  profiles: CreatorVoiceProfileRow[];
  onProfilesChanged: (profiles: CreatorVoiceProfileRow[]) => void;
}

export function CreatorVoicePanel({ profiles, onProfilesChanged }: CreatorVoicePanelProps) {
  const [selectedId, setSelectedId] = useState<string>(profiles[0]?.id ?? "");
  const active = profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null;

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSampleTitle, setNewSampleTitle] = useState("Sample 1");
  const [newSampleCategory, setNewSampleCategory] = useState("YouTube Description");
  const [newSampleText, setNewSampleText] = useState("");

  const [editName, setEditName] = useState(active?.name ?? "");
  const [editLang, setEditLang] = useState(active?.preferredLanguage ?? "Hinglish – English Script Only");
  const [editRatio, setEditRatio] = useState(active?.hindiEnglishRatio ?? "40% Hindi / 60% English");
  const [editTeachingTone, setEditTeachingTone] = useState(active?.teachingTone ?? "");
  const [editCtaStyle, setEditCtaStyle] = useState(active?.ctaStyle ?? "");
  const [editVocab, setEditVocab] = useState((active?.preferredVocabulary ?? []).join(", "));
  const [editAvoided, setEditAvoided] = useState((active?.avoidedVocabulary ?? []).join(", "));
  const [editExpressions, setEditExpressions] = useState((active?.commonExpressions ?? []).join(", "));

  const [testInput, setTestInput] = useState(
    "In today's fast-paced world, let's dive into Thermodynamics for NEET 2027. Don't forget to like, share, and subscribe!"
  );
  const [testOutput, setTestOutput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const selectProfile = (p: CreatorVoiceProfileRow) => {
    setSelectedId(p.id);
    setEditName(p.name);
    setEditLang(p.preferredLanguage);
    setEditRatio(p.hindiEnglishRatio);
    setEditTeachingTone(p.teachingTone);
    setEditCtaStyle(p.ctaStyle || "");
    setEditVocab(p.preferredVocabulary.join(", "));
    setEditAvoided(p.avoidedVocabulary.join(", "));
    setEditExpressions(p.commonExpressions.join(", "));
    setTestOutput("");
  };

  const handleCreate = async () => {
    if (!newName.trim()) {
      toast.error("Profile name is required.");
      return;
    }
    setBusy("create");
    try {
      const samples = newSampleText.trim().length >= 10
        ? [{ title: newSampleTitle, category: newSampleCategory, content: newSampleText.trim() }]
        : [];
      const res = await fetch("/api/team/content-studio/authenticity/voice-profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          samples,
          autoAnalyzeSamples: samples.length > 0,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to create profile");
      const next = [json.data, ...profiles];
      onProfilesChanged(next);
      selectProfile(json.data);
      setShowCreate(false);
      setNewName("");
      setNewSampleText("");
      toast.success("Creator Voice profile created");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  };

  const handleSaveEdits = async () => {
    if (!active) return;
    setBusy("save");
    try {
      const splitCsv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
      const res = await fetch(`/api/team/content-studio/authenticity/voice-profiles/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE",
          name: editName,
          preferredLanguage: editLang,
          hindiEnglishRatio: editRatio,
          teachingTone: editTeachingTone,
          ctaStyle: editCtaStyle,
          preferredVocabulary: splitCsv(editVocab),
          avoidedVocabulary: splitCsv(editAvoided),
          commonExpressions: splitCsv(editExpressions),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Save failed");
      onProfilesChanged(profiles.map((p) => (p.id === active.id ? json.data : p)));
      toast.success("Voice profile updated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setBusy(null);
    }
  };

  const handleAddAndAnalyzeSample = async () => {
    if (!active || newSampleText.trim().length < 10) {
      toast.error("Paste a writing sample of at least 10 characters.");
      return;
    }
    setBusy("analyze");
    try {
      const existingSamples = Array.isArray(active.sampleTexts) ? active.sampleTexts : [];
      const samples = [
        ...existingSamples,
        {
          title: newSampleTitle.trim() || `Sample ${existingSamples.length + 1}`,
          category: newSampleCategory,
          content: newSampleText.trim(),
          addedAt: new Date().toISOString(),
        },
      ];
      const res = await fetch(`/api/team/content-studio/authenticity/voice-profiles/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ANALYZE_SAMPLES", samples }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Analysis failed");
      onProfilesChanged(profiles.map((p) => (p.id === active.id ? json.data : p)));
      selectProfile(json.data);
      setNewSampleText("");
      toast.success("Samples analyzed & profile updated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    if (!active) return;
    setBusy("test");
    try {
      const res = await fetch(`/api/team/content-studio/authenticity/voice-profiles/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "TEST_PROFILE", testText: testInput }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Test failed");
      setTestOutput(json.data.testOutput);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Test failed");
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    if (!active) return;
    setBusy("reset");
    try {
      const res = await fetch(`/api/team/content-studio/authenticity/voice-profiles/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Reset failed");
      onProfilesChanged(profiles.map((p) => (p.id === active.id ? json.data : p)));
      selectProfile(json.data);
      toast.success("Profile reset");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (!active) return;
    setBusy("delete");
    try {
      const res = await fetch(`/api/team/content-studio/authenticity/voice-profiles/${active.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Delete failed");
      const remaining = profiles.filter((p) => p.id !== active.id);
      onProfilesChanged(remaining);
      if (remaining[0]) selectProfile(remaining[0]);
      toast.success("Profile deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Profiles List */}
      <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <Mic2 className="w-4 h-4 text-[#0050cb]" />
            Creator Voice Profiles
          </h3>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-[#0050cb] text-white px-2.5 py-1 text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>
        </div>

        {showCreate && (
          <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20 p-3 space-y-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Profile name (e.g., Firoz Sir – Shorts)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
            <textarea
              rows={3}
              value={newSampleText}
              onChange={(e) => setNewSampleText(e.target.value)}
              placeholder="Optional: Paste a real writing sample to auto-learn style..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={busy === "create"}
              onClick={handleCreate}
              className="w-full rounded-lg bg-[#0050cb] text-white py-1.5 text-xs font-semibold"
            >
              {busy === "create" ? "Creating..." : "Create & Analyze"}
            </button>
          </div>
        )}

        <div className="space-y-2">
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => selectProfile(p)}
              className={`w-full text-left rounded-lg border p-3 transition ${
                active?.id === p.id
                  ? "border-[#0050cb] bg-blue-50/50 dark:bg-blue-950/20"
                  : "border-slate-200 dark:border-slate-800 hover:border-slate-300"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">{p.name}</span>
                {p.isDefault && (
                  <span className="text-[10px] bg-[#0050cb]/10 text-[#0050cb] px-1.5 py-0.5 rounded font-medium">
                    Default
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{p.description || p.preferredLanguage}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Profile Editor & Sample Analyzer */}
      <div className="lg:col-span-8 space-y-4">
        {active && (
          <>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                <h3 className="text-sm font-semibold">Edit &amp; Preview Profile</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={handleReset}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={handleDelete}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 text-red-600 px-2.5 py-1 text-xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={handleSaveEdits}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0050cb] text-white px-3 py-1 text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save Changes
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Profile Name</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Preferred Language</label>
                  <select
                    value={editLang}
                    onChange={(e) => setEditLang(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  >
                    {OUTPUT_LANGUAGES.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Hindi-English Ratio</label>
                  <input
                    type="text"
                    value={editRatio}
                    onChange={(e) => setEditRatio(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Teaching Tone</label>
                  <input
                    type="text"
                    value={editTeachingTone}
                    onChange={(e) => setEditTeachingTone(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">CTA Style</label>
                  <input
                    type="text"
                    value={editCtaStyle}
                    onChange={(e) => setEditCtaStyle(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Preferred Vocabulary (comma-separated)</label>
                  <textarea
                    rows={2}
                    value={editVocab}
                    onChange={(e) => setEditVocab(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Avoided Vocabulary</label>
                  <textarea
                    rows={2}
                    value={editAvoided}
                    onChange={(e) => setEditAvoided(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Common Expressions</label>
                  <textarea
                    rows={2}
                    value={editExpressions}
                    onChange={(e) => setEditExpressions(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Upload/Paste Writing Samples */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <h4 className="text-sm font-semibold flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#0050cb]" />
                Learn from Real Creator Samples ({Array.isArray(active.sampleTexts) ? active.sampleTexts.length : 0} saved)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newSampleTitle}
                  onChange={(e) => setNewSampleTitle(e.target.value)}
                  placeholder="Sample title"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={newSampleCategory}
                  onChange={(e) => setNewSampleCategory(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                >
                  <option>YouTube Description</option>
                  <option>WhatsApp Announcement</option>
                  <option>Social Media Post</option>
                  <option>Teaching Script</option>
                  <option>Speech / Motivation</option>
                  <option>Promotional Content</option>
                </select>
              </div>
              <textarea
                rows={4}
                value={newSampleText}
                onChange={(e) => setNewSampleText(e.target.value)}
                placeholder="Paste your real YouTube description, WhatsApp message, or teaching script here..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={busy === "analyze"}
                onClick={handleAddAndAnalyzeSample}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0050cb] text-white px-4 py-2 text-xs font-semibold"
              >
                {busy === "analyze" ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {busy === "analyze" ? "Analyzing Style..." : "Add Sample & Analyze Style"}
              </button>
            </div>

            {/* Test Profile */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <h4 className="text-sm font-semibold flex items-center gap-1.5">
                <Play className="w-4 h-4 text-emerald-600" />
                Test Profile Live
              </h4>
              <textarea
                rows={2}
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={busy === "test"}
                onClick={handleTest}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold"
              >
                {busy === "test" ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run Voice Test
              </button>
              {testOutput && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 text-xs whitespace-pre-wrap">
                  {testOutput}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
