"use client";

import React, { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Sparkles,
  RefreshCw,
  Copy,
  Save,
  Download,
  Upload,
  Undo2,
  Redo2,
  Columns2,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Wand2,
  BookOpen,
  History,
  RotateCcw,
  PlusCircle,
} from "lucide-react";
import {
  ContentQualityScore,
  OUTPUT_LANGUAGES,
  TEXT_CONTENT_TYPES,
  TEXT_LENGTH_OPTIONS,
  TEXT_PLATFORMS,
  TEXT_REFINEMENT_MODES,
  TextQuickAction,
  TextStageAnalysis,
} from "@/lib/ai-studio/authenticity/types";
import type {
  BrandStyleProfileRow,
  CreatorVoiceProfileRow,
  ImportableScriptRow,
  ProviderOption,
  RefinementProjectRow,
} from "./client-types";

interface TextStudioPanelProps {
  voiceProfiles: CreatorVoiceProfileRow[];
  brandProfiles: BrandStyleProfileRow[];
  projects: RefinementProjectRow[];
  importableScripts: ImportableScriptRow[];
  textProviders: ProviderOption[];
  activeProject: RefinementProjectRow | null;
  onProjectUpdated: (project: RefinementProjectRow) => void;
}

const QUICK_ACTIONS: Array<{ action: TextQuickAction; label: string }> = [
  { action: "REFINE_AGAIN", label: "Refine Again" },
  { action: "SHORTEN", label: "Shorten" },
  { action: "EXPAND", label: "Expand" },
  { action: "MAKE_CONVERSATIONAL", label: "Make More Conversational" },
  { action: "MAKE_PROFESSIONAL", label: "Make More Professional" },
  { action: "IMPROVE_HOOK", label: "Improve Hook" },
  { action: "IMPROVE_CTA", label: "Improve CTA" },
  { action: "SIMPLIFY", label: "Simplify" },
  { action: "CHANGE_TONE", label: "Change Tone" },
  { action: "CONVERT_HINGLISH", label: "Convert to Hinglish" },
  { action: "CONVERT_ENGLISH", label: "Convert to English" },
  { action: "CONVERT_ROMAN_HINDI", label: "Convert to Roman Hindi" },
  { action: "REMOVE_UNNECESSARY_WORDS", label: "Remove Unnecessary Words" },
  { action: "FIX_GRAMMAR", label: "Fix Grammar" },
  { action: "PRESERVE_MEANING", label: "Preserve Original Meaning" },
];

export function TextStudioPanel({
  voiceProfiles,
  brandProfiles,
  projects,
  importableScripts,
  textProviders,
  activeProject,
  onProjectUpdated,
}: TextStudioPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [projectId, setProjectId] = useState<string | null>(activeProject?.id ?? null);
  const [projectTitle, setProjectTitle] = useState<string>(activeProject?.title ?? "");
  const [contentType, setContentType] = useState<string>(activeProject?.contentType ?? "YouTube Description");
  const [language, setLanguage] = useState<string>(activeProject?.language ?? "Hinglish – English Script Only");
  const [mode, setMode] = useState<string>(activeProject?.tone ?? "Natural Creator Voice");
  const [targetAudience, setTargetAudience] = useState<string>(activeProject?.targetAudience ?? "NEET UG Students");
  const [platform, setPlatform] = useState<string>(activeProject?.platform ?? "YouTube");
  const [creatorVoiceId, setCreatorVoiceId] = useState<string>(
    activeProject?.creatorVoiceProfileId ?? voiceProfiles.find((v) => v.isDefault)?.id ?? ""
  );
  const [brandProfileId, setBrandProfileId] = useState<string>(
    activeProject?.brandStyleProfileId ?? brandProfiles.find((b) => b.isDefault)?.id ?? ""
  );
  const [seoMode, setSeoMode] = useState<boolean>(activeProject?.seoMode ?? false);
  const [targetLength, setTargetLength] = useState<string>(activeProject?.targetLength ?? "Medium");
  const [customInstructions, setCustomInstructions] = useState<string>(activeProject?.customInstructions ?? "");
  const [preferredProvider, setPreferredProvider] = useState<string>("");

  const latestVersion = activeProject?.versions?.[0];
  const [originalText, setOriginalText] = useState<string>(latestVersion?.originalInput ?? "");
  const [refinedText, setRefinedText] = useState<string>(
    latestVersion?.userEditedOutput || latestVersion?.refinedOutput || ""
  );
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);

  const [viewMode, setViewMode] = useState<"compare" | "split" | "refined">("compare");
  const [showImportModal, setShowImportModal] = useState(false);
  const [showVersionsDrawer, setShowVersionsDrawer] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [qualityAssessment, setQualityAssessment] = useState<ContentQualityScore | null>(
    latestVersion?.analysisResultJson?.qualityAssessment ?? null
  );
  const [stageAnalysis, setStageAnalysis] = useState<TextStageAnalysis | null>(
    latestVersion?.analysisResultJson?.stageAnalysis ?? null
  );
  const [lastMeta, setLastMeta] = useState<{ provider?: string; model?: string; devanagariRemoved?: number } | null>(
    latestVersion?.provider ? { provider: latestVersion.provider, model: latestVersion.model || undefined } : null
  );

  const currentProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? activeProject ?? null,
    [projects, projectId, activeProject]
  );

  const handleRestoreVersion = async (versionId: string) => {
    if (!projectId) return;
    setRestoringVersionId(versionId);
    try {
      const res = await fetch(
        `/api/team/content-studio/authenticity/projects/${projectId}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "RESTORE", versionId }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Restore failed");
      const updatedProj = json.data as RefinementProjectRow;
      onProjectUpdated(updatedProj);
      const restoredLatest = updatedProj.versions?.[0];
      if (restoredLatest) {
        if (restoredLatest.originalInput) setOriginalText(restoredLatest.originalInput);
        setUndoStack((prev) => [...prev.slice(-24), refinedText]);
        setRefinedText(restoredLatest.userEditedOutput || restoredLatest.refinedOutput || "");
        setQualityAssessment(restoredLatest.analysisResultJson?.qualityAssessment ?? null);
        setStageAnalysis(restoredLatest.analysisResultJson?.stageAnalysis ?? null);
      }
      setShowVersionsDrawer(false);
      toast.success("Version restored");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to restore version");
    } finally {
      setRestoringVersionId(null);
    }
  };

  const handleNewDraft = () => {
    setProjectId(null);
    setProjectTitle("");
    setOriginalText("");
    setRefinedText("");
    setUndoStack([]);
    setRedoStack([]);
    setQualityAssessment(null);
    setStageAnalysis(null);
    setLastMeta(null);
    setShowVersionsDrawer(false);
  };

  const devanagariWarningCount = useMemo(() => {
    if (language !== "Hinglish – English Script Only" && language !== "Hinglish – Roman Script") return 0;
    const matches = refinedText.match(/[\u0900-\u097F]/g);
    return matches ? matches.length : 0;
  }, [refinedText, language]);

  const updateRefinedWithHistory = (next: string) => {
    setUndoStack((prev) => [...prev.slice(-24), refinedText]);
    setRedoStack([]);
    setRefinedText(next);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1]!;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, refinedText]);
    setRefinedText(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1]!;
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, refinedText]);
    setRefinedText(next);
  };

  const handleRefine = async (action: TextQuickAction = "REFINE") => {
    if (!originalText.trim() && !refinedText.trim()) {
      toast.error("Please paste or import text first.");
      return;
    }
    setLoadingAction(action);
    try {
      const res = await fetch("/api/team/content-studio/authenticity/text/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          title: projectTitle.trim() || undefined,
          inputText: originalText.trim() || refinedText.trim(),
          previousRefinedText: action !== "REFINE" ? refinedText : undefined,
          action,
          contentType,
          language,
          mode,
          targetAudience,
          platform,
          seoMode,
          targetLength,
          customInstructions: customInstructions.trim() || undefined,
          creatorVoiceProfileId: creatorVoiceId || null,
          brandStyleProfileId: brandProfileId || null,
          preferredProvider: preferredProvider || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Refinement failed");
      }

      const d = json.data;
      if (refinedText) {
        setUndoStack((prev) => [...prev.slice(-24), refinedText]);
        setRedoStack([]);
      }
      setRefinedText(d.refinedText);
      setQualityAssessment(d.qualityAssessment);
      setStageAnalysis(d.stageAnalysis);
      setLastMeta({
        provider: d.provider,
        model: d.model,
        devanagariRemoved: d.devanagariRemovedCount,
      });

      if (d.project) {
        setProjectId(d.project.id);
        setProjectTitle(d.project.title);
        onProjectUpdated(d.project);
      }
      toast.success(`Refined via ${d.provider} (${d.model})`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to refine text");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSaveManualEdits = async () => {
    if (!refinedText.trim()) {
      toast.error("Nothing to save yet.");
      return;
    }
    setSaving(true);
    try {
      if (!projectId) {
        const res = await fetch("/api/team/content-studio/authenticity/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: projectTitle.trim() || `${contentType} — ${new Date().toLocaleDateString()}`,
            projectKind: "TEXT",
            contentType,
            platform,
            language,
            tone: mode,
            targetAudience,
            originalInput: originalText || refinedText,
            refinedOutput: refinedText,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || "Save failed");
        setProjectId(json.data.id);
        setProjectTitle(json.data.title);
        onProjectUpdated(json.data);
      } else {
        const res = await fetch(`/api/team/content-studio/authenticity/projects/${projectId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: projectTitle.trim() || undefined,
            originalInput: originalText,
            userEditedOutput: refinedText,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || "Save failed");
        onProjectUpdated(json.data);
      }
      toast.success("Saved as new version");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await fetch("/api/team/content-studio/authenticity/text/upload", {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Upload failed");
      setOriginalText(json.data.text);
      if (!projectTitle) setProjectTitle(file.name.replace(/\.[^.]+$/, ""));
      toast.success(`Loaded ${json.data.format}: ${json.data.filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to read file");
    } finally {
      e.target.value = "";
    }
  };

  const handleCopy = async () => {
    const textToCopy = refinedText || originalText;
    if (!textToCopy) return;
    await navigator.clipboard.writeText(textToCopy);
    toast.success("Copied to clipboard");
  };

  const handleExport = () => {
    const content = refinedText || originalText;
    if (!content) return;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(projectTitle || "refined-content").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* LEFT PANEL: Settings & Controls */}
      <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Refinement Settings</h3>
          <span className="text-[11px] text-[#0050cb] font-medium">7-Stage Pipeline</span>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Project Title</label>
          <input
            type="text"
            value={projectTitle}
            onChange={(e) => setProjectTitle(e.target.value)}
            placeholder="e.g., NEET 2027 Chemistry Launch"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Content Type</label>
            <select
              value={contentType}
              onChange={(e) => setContentType(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              {TEXT_CONTENT_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Platform</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              {TEXT_PLATFORMS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Output Language</label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            {OUTPUT_LANGUAGES.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
          {(language === "Hinglish – English Script Only" || language === "Hinglish – Roman Script") && (
            <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
              Roman script enforced — Devanagari characters excluded.
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Tone / Mode</label>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            {TEXT_REFINEMENT_MODES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Target Audience</label>
          <input
            type="text"
            value={targetAudience}
            onChange={(e) => setTargetAudience(e.target.value)}
            placeholder="NEET UG Students, Class 11/12..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Creator Voice</label>
          <select
            value={creatorVoiceId}
            onChange={(e) => setCreatorVoiceId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            <option value="">None (Standard Authentic)</option>
            {voiceProfiles.map((vp) => (
              <option key={vp.id} value={vp.id}>{vp.name}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Length</label>
            <select
              value={targetLength}
              onChange={(e) => setTargetLength(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              {TEXT_LENGTH_OPTIONS.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">AI Provider</label>
            <select
              value={preferredProvider}
              onChange={(e) => setPreferredProvider(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              <option value="">Auto Router</option>
              {textProviders.map((p) => (
                <option key={`${p.provider}-${p.modelId}`} value={p.provider}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">SEO Mode (Natural Keywords)</span>
          <input
            type="checkbox"
            checked={seoMode}
            onChange={(e) => setSeoMode(e.target.checked)}
            className="rounded text-[#0050cb]"
          />
        </label>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Custom Instructions</label>
          <textarea
            rows={2}
            value={customInstructions}
            onChange={(e) => setCustomInstructions(e.target.value)}
            placeholder="Optional specific guidance..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <button
          type="button"
          disabled={Boolean(loadingAction)}
          onClick={() => handleRefine("REFINE")}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0050cb] hover:bg-[#0040a8] disabled:opacity-60 text-white px-4 py-2.5 text-sm font-semibold transition"
        >
          {loadingAction === "REFINE" ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {loadingAction === "REFINE" ? "Refining..." : "Refine Content"}
        </button>
      </div>

      {/* CENTER PANEL: Editor & Comparison */}
      <div className="xl:col-span-6 space-y-3">
        {/* Toolbar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.docx"
              onChange={handleUploadFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload TXT/DOCX
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Import Saved
            </button>
            <button
              type="button"
              onClick={() => setShowVersionsDrawer((v) => !v)}
              disabled={!currentProject || currentProject.versions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <History className="w-3.5 h-3.5" />
              Versions ({currentProject?.versions.length ?? 0})
            </button>
            <button
              type="button"
              onClick={handleNewDraft}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Start a fresh draft"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              New
            </button>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
              {(["compare", "split", "refined"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md capitalize ${
                    viewMode === m ? "bg-[#0050cb] text-white" : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {m === "compare" ? "Side-by-Side" : m === "split" ? "Stacked" : "Refined Only"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Undo"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Redo"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy
            </button>
            <button
              type="button"
              onClick={handleSaveManualEdits}
              disabled={saving}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
          </div>
        </div>

        {/* Inline Version History Drawer */}
        {showVersionsDrawer && currentProject && (
          <div className="bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#0050cb]" />
                Version History — {currentProject.title}
              </span>
              <button type="button" onClick={() => setShowVersionsDrawer(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {currentProject.versions.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      v{v.versionNumber}: {v.label}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {v.stage} {v.provider ? `• ${v.provider}` : ""} • {new Date(v.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={restoringVersionId === v.id}
                    onClick={() => void handleRestoreVersion(v.id)}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md border border-[#0050cb]/40 text-[#0050cb] hover:bg-blue-50 dark:hover:bg-blue-950/30 px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {restoringVersionId === v.id ? "Restoring..." : "Restore"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Import Drawer */}
        {showImportModal && (
          <div className="bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Import from AI Studio Scripts or Saved Projects</span>
              <button type="button" onClick={() => setShowImportModal(false)} className="text-xs text-slate-500">Close</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
              {importableScripts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setOriginalText(s.bodyMarkdown);
                    setProjectTitle(s.title);
                    setShowImportModal(false);
                    toast.success("Imported script");
                  }}
                  className="text-left p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#0050cb] text-xs"
                >
                  <div className="font-medium truncate">{s.title}</div>
                  <div className="text-[11px] text-slate-500 truncate">{s.project?.title || "Script"}</div>
                </button>
              ))}
              {projects.filter((p) => p.projectKind === "TEXT" && p.versions[0]?.originalInput).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setProjectId(p.id);
                    setProjectTitle(p.title);
                    setOriginalText(p.versions[0]?.originalInput || "");
                    setRefinedText(p.versions[0]?.userEditedOutput || p.versions[0]?.refinedOutput || "");
                    setShowImportModal(false);
                    toast.success("Loaded saved project");
                  }}
                  className="text-left p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#0050cb] text-xs"
                >
                  <div className="font-medium truncate">{p.title}</div>
                  <div className="text-[11px] text-slate-500">v{p.currentVersionNumber} • {p.contentType}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Editors */}
        <div
          className={`grid gap-3 ${
            viewMode === "compare" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {viewMode !== "refined" && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  Original / Draft / Brief
                </span>
                <span className="text-[11px] text-slate-400">{originalText.split(/\s+/).filter(Boolean).length} words</span>
              </div>
              <textarea
                rows={16}
                value={originalText}
                onChange={(e) => setOriginalText(e.target.value)}
                placeholder="Paste AI-generated text, draft copy, or a writing brief here..."
                className="w-full flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0050cb]/30"
              />
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#0050cb] flex items-center gap-1.5">
                <Columns2 className="w-3.5 h-3.5" />
                Refined Output (Editable)
              </span>
              <span className="text-[11px] text-slate-400">
                {refinedText.split(/\s+/).filter(Boolean).length} words
                {lastMeta?.provider ? ` • ${lastMeta.provider}` : ""}
              </span>
            </div>
            {devanagariWarningCount > 0 && (
              <div className="mb-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                Detected {devanagariWarningCount} Devanagari characters while Roman-only Hinglish is selected. Click &quot;Convert to Roman Hindi&quot; to transliterate.
              </div>
            )}
            <textarea
              rows={16}
              value={refinedText}
              onChange={(e) => updateRefinedWithHistory(e.target.value)}
              placeholder="Refined, human-edited content will appear here. You can edit it directly."
              className="w-full flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0050cb]/30"
            />
          </div>
        </div>

        {/* Quick Actions */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
            <Wand2 className="w-3.5 h-3.5 text-[#0050cb]" />
            Editorial Quick Actions
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_ACTIONS.map((qa) => (
              <button
                key={qa.action}
                type="button"
                disabled={Boolean(loadingAction)}
                onClick={() => handleRefine(qa.action)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-[#0050cb] hover:text-[#0050cb] px-2.5 py-1 text-xs font-medium transition disabled:opacity-50"
              >
                {loadingAction === qa.action ? "Working..." : qa.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* RIGHT PANEL: Content Quality Assessment */}
      <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 h-fit">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Content Quality Assessment</h3>
            <p className="text-[11px] text-slate-500">Editorial &amp; Brand Criteria</p>
          </div>
          {qualityAssessment && (
            <div className="text-right">
              <div className="text-xl font-bold text-[#0050cb]">{qualityAssessment.overallScore}</div>
              <div className="text-[10px] text-slate-400">/ 100</div>
            </div>
          )}
        </div>

        {!qualityAssessment ? (
          <div className="text-center py-10 text-xs text-slate-500 space-y-2">
            <Sparkles className="w-6 h-6 mx-auto text-slate-300" />
            <p>Run Refine Content to see detailed editorial scores, readability, naturalness, repetition, and brand alignment.</p>
          </div>
        ) : (
          <>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2.5">
              {qualityAssessment.disclaimer}
            </p>

            <div className="space-y-2.5">
              {Object.entries(qualityAssessment.metrics).map(([key, item]) => (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium capitalize text-slate-700 dark:text-slate-300">
                      {key.replace(/([A-Z])/g, " $1")}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">{item.score}/100</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        item.score >= 80 ? "bg-emerald-500" : item.score >= 60 ? "bg-[#0050cb]" : "bg-amber-500"
                      }`}
                      style={{ width: `${item.score}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug">{item.reason}</p>
                </div>
              ))}
            </div>

            {qualityAssessment.issues.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  Content Issues ({qualityAssessment.issues.length})
                </h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {qualityAssessment.issues.map((iss, i) => (
                    <div key={i} className="rounded-lg border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-2 text-[11px]">
                      <div className="font-semibold text-amber-900 dark:text-amber-300">{iss.category} ({iss.severity})</div>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5">{iss.explanation}</p>
                      <p className="text-[#0050cb] mt-0.5">Fix: {iss.suggestion}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {stageAnalysis?.languageValidation && (
              <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${
                      stageAnalysis.languageValidation.passed ? "text-emerald-600" : "text-amber-500"
                    }`}
                  />
                  Stage 6: Language Validation
                </h4>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {stageAnalysis.languageValidation.notes}
                </p>
              </div>
            )}

            {stageAnalysis && stageAnalysis.preservedFacts.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Preserved Facts ({stageAnalysis.preservedFacts.length})
                </h4>
                <ul className="text-[11px] text-slate-600 dark:text-slate-400 list-disc pl-4 space-y-0.5">
                  {stageAnalysis.preservedFacts.slice(0, 6).map((f, idx) => (
                    <li key={idx}>{f}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
