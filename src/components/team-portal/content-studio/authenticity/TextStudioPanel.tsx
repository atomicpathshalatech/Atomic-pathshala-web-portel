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
  SlidersHorizontal,
  ShieldCheck,
  UserCheck,
  Check,
  X,
  ScanSearch,
  ListChecks,
  BookmarkPlus,
} from "lucide-react";
import {
  ChangeLedgerEntry,
  ContentQualityScore,
  DetectionEntry,
  OUTPUT_LANGUAGES,
  QUALITY_METRIC_LABELS,
  QualityMetricKey,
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

const HUMANIZE_TONES = [
  "Natural & Conversational",
  "Professional",
  "Energetic",
  "Educational",
  "Storytelling",
  "YouTube Creator Style",
  "Hinglish Style",
] as const;

const REWRITE_ACTIONS: Array<{ action: TextQuickAction; label: string }> = [
  { action: "SHORTEN", label: "Shorten" },
  { action: "EXPAND", label: "Expand" },
  { action: "IMPROVE_HOOK", label: "Improve Hook" },
  { action: "IMPROVE_CTA", label: "Improve CTA" },
  { action: "SIMPLIFY", label: "Simplify" },
  { action: "CONVERT_HINGLISH", label: "Convert to Hinglish" },
  { action: "CONVERT_ENGLISH", label: "Convert to English" },
  { action: "CONVERT_ROMAN_HINDI", label: "Convert to Roman Hindi" },
  { action: "REMOVE_UNNECESSARY_WORDS", label: "Remove Filler Words" },
  { action: "FIX_GRAMMAR", label: "Fix Grammar" },
  { action: "PRESERVE_MEANING", label: "Light Polish" },
];

type ToolbarGroup = "edit" | "humanize" | "improve" | "rewrite" | "ai-tools";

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
  const refinedTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const originalTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [projectId, setProjectId] = useState<string | null>(activeProject?.id ?? null);
  const [projectTitle, setProjectTitle] = useState<string>(activeProject?.title ?? "");
  const [contentType, setContentType] = useState<string>(activeProject?.contentType ?? "YouTube Description");
  const [language, setLanguage] = useState<string>(activeProject?.language ?? "Hinglish – English Script Only");
  const [mode, setMode] = useState<string>(activeProject?.tone ?? "Natural Creator Voice");
  const [humanizeTone, setHumanizeTone] = useState<string>("Natural & Conversational");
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

  // Selection-aware preview state
  const [selectionState, setSelectionState] = useState<{
    target: "original" | "refined";
    start: number;
    end: number;
    text: string;
  } | null>(null);
  const [pendingPreview, setPendingPreview] = useState<{
    action: TextQuickAction;
    resultText: string;
    isSelection: boolean;
    selectionRange?: { target: "original" | "refined"; start: number; end: number };
  } | null>(null);

  const [activeToolbar, setActiveToolbar] = useState<ToolbarGroup>("humanize");
  const [viewMode, setViewMode] = useState<"compare" | "refined">("compare");
  const [showImportModal, setShowImportModal] = useState(false);
  const [showVersionsDrawer, setShowVersionsDrawer] = useState(false);
  const [showQualityPanel, setShowQualityPanel] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [qualityAssessment, setQualityAssessment] = useState<ContentQualityScore | null>(
    latestVersion?.analysisResultJson?.qualityAssessment ?? null
  );
  const [stageAnalysis, setStageAnalysis] = useState<TextStageAnalysis | null>(
    latestVersion?.analysisResultJson?.stageAnalysis ?? null
  );
  const [detection, setDetection] = useState<DetectionEntry[]>(latestVersion?.detectionJson ?? []);
  const [changeLedger, setChangeLedger] = useState<ChangeLedgerEntry[]>(
    latestVersion?.changeLedgerJson ?? []
  );
  const [showLedger, setShowLedger] = useState(false);
  const [savingStyle, setSavingStyle] = useState(false);
  const [lastMeta, setLastMeta] = useState<{ provider?: string; model?: string } | null>(
    latestVersion?.provider ? { provider: latestVersion.provider, model: latestVersion.model || undefined } : null
  );

  const currentProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? activeProject ?? null,
    [projects, projectId, activeProject]
  );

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

  const captureSelection = (target: "original" | "refined", el: HTMLTextAreaElement) => {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end > start) {
      const text = el.value.slice(start, end);
      if (text.trim().length >= 5) {
        setSelectionState({ target, start, end, text });
        return;
      }
    }
    setSelectionState(null);
  };

  const runAction = async (
    action: TextQuickAction,
    opts?: { toneOverride?: string; previewMode?: boolean }
  ) => {
    const useSelection = Boolean(selectionState && selectionState.text.trim().length >= 5);
    const baseFullText = refinedText.trim() || originalText.trim();
    const textToSend = useSelection ? selectionState!.text : baseFullText;

    if (!textToSend || textToSend.length < 5) {
      toast.error("Please enter or select at least 5 characters first.");
      return;
    }

    setLoadingAction(action);
    setErrorMsg(null);
    try {
      const effectiveMode =
        action === "HUMANIZE"
          ? opts?.toneOverride || humanizeTone
          : mode;

      const res = await fetch("/api/team/content-studio/authenticity/text/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: useSelection ? null : projectId,
          title: projectTitle.trim() || undefined,
          inputText: useSelection ? textToSend : (originalText.trim() || refinedText.trim()),
          previousRefinedText: !useSelection && action !== "REFINE" ? refinedText : undefined,
          action,
          contentType,
          language,
          mode: effectiveMode,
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
        throw new Error(json.error || "Action failed");
      }

      const d = json.data;
      setQualityAssessment(d.qualityAssessment);
      setStageAnalysis(d.stageAnalysis);
      if (Array.isArray(d.detection)) setDetection(d.detection);
      if (Array.isArray(d.changeLedger)) setChangeLedger(d.changeLedger);
      if ((d.detection?.length || d.changeLedger?.length) && !useSelection) setShowLedger(true);
      setLastMeta({ provider: d.provider, model: d.model });

      if (useSelection || opts?.previewMode) {
        setPendingPreview({
          action,
          resultText: d.refinedText,
          isSelection: useSelection,
          selectionRange: useSelection && selectionState
            ? { target: selectionState.target, start: selectionState.start, end: selectionState.end }
            : undefined,
        });
        toast.success(`${action === "HUMANIZE" ? "Humanized" : "Improved"} preview ready — click Apply to update.`);
      } else {
        if (refinedText) {
          setUndoStack((prev) => [...prev.slice(-24), refinedText]);
          setRedoStack([]);
        }
        setRefinedText(d.refinedText);
        if (d.project) {
          setProjectId(d.project.id);
          setProjectTitle(d.project.title);
          onProjectUpdated(d.project);
        }
        toast.success(`Updated via ${d.provider} (${d.model})`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to process text";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  const applyPendingPreview = () => {
    if (!pendingPreview) return;
    if (pendingPreview.isSelection && pendingPreview.selectionRange) {
      const { target, start, end } = pendingPreview.selectionRange;
      const base = target === "refined" ? refinedText : originalText;
      const updated = base.slice(0, start) + pendingPreview.resultText + base.slice(end);
      updateRefinedWithHistory(updated);
    } else {
      updateRefinedWithHistory(pendingPreview.resultText);
    }
    setPendingPreview(null);
    setSelectionState(null);
    toast.success("Applied changes");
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

  // §2: learn from an APPROVED output — append it to the selected Creator Voice
  // profile's samples and refresh its fingerprint. Explicit action only.
  const handleSaveApprovedStyle = async () => {
    if (!creatorVoiceId) {
      toast.error("Pick a Creator Voice profile (AI Tools tab) to save this style into.");
      return;
    }
    const content = refinedText.trim();
    if (content.length < 20) {
      toast.error("Refine some text first, then save it as an approved style.");
      return;
    }
    setSavingStyle(true);
    try {
      const res = await fetch(
        `/api/team/content-studio/authenticity/voice-profiles/${creatorVoiceId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "ADD_APPROVED_SAMPLE",
            approvedTitle: projectTitle.trim() || `${contentType} approved`,
            approvedContent: content,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Could not save style");
      toast.success(
        json.data?.learned
          ? "Saved as approved style — the creator voice learned from it."
          : "Saved as an approved sample."
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save style");
    } finally {
      setSavingStyle(false);
    }
  };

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
        updateRefinedWithHistory(restoredLatest.userEditedOutput || restoredLatest.refinedOutput || "");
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

  const handleNewDraft = () => {
    setProjectId(null);
    setProjectTitle("");
    setOriginalText("");
    setRefinedText("");
    setUndoStack([]);
    setRedoStack([]);
    setQualityAssessment(null);
    setStageAnalysis(null);
    setDetection([]);
    setChangeLedger([]);
    setShowLedger(false);
    setPendingPreview(null);
    setSelectionState(null);
    setErrorMsg(null);
  };

  return (
    <div className="space-y-3">
      {/* CLEAN ORGANIZED MAIN TOOLBAR: Edit | Humanize | Improve | Rewrite | AI Tools */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 space-y-2.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Primary Toolbar Tabs */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
            {(
              [
                { id: "edit", label: "Edit" },
                { id: "humanize", label: "Humanize" },
                { id: "improve", label: "Improve" },
                { id: "rewrite", label: "Rewrite" },
                { id: "ai-tools", label: "AI Tools" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveToolbar(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                  activeToolbar === tab.id
                    ? "bg-white dark:bg-slate-900 text-[#0050cb] shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Always-Accessible Quick Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            {selectionState && (
              <span className="text-[11px] font-medium bg-blue-50 dark:bg-blue-950/40 text-[#0050cb] px-2 py-1 rounded-md">
                Selected ({selectionState.text.length} chars)
              </span>
            )}
            <button
              type="button"
              disabled={Boolean(loadingAction)}
              onClick={() => void runAction("HUMANIZE", { previewMode: true })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0050cb] hover:bg-[#0040a8] disabled:opacity-50 text-white px-3 py-1.5 text-xs font-semibold"
            >
              {loadingAction === "HUMANIZE" ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserCheck className="w-3.5 h-3.5" />
              )}
              {loadingAction === "HUMANIZE" ? "Humanizing..." : "Humanize"}
            </button>
            <button
              type="button"
              disabled={Boolean(loadingAction)}
              onClick={() => void runAction("IMPROVE", { previewMode: true })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-semibold"
            >
              {loadingAction === "IMPROVE" ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {loadingAction === "IMPROVE" ? "Improving..." : "Improve"}
            </button>
            <button
              type="button"
              onClick={() => setShowQualityPanel((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                showQualityPanel
                  ? "border-[#0050cb] text-[#0050cb] bg-blue-50/40"
                  : "border-slate-200 dark:border-slate-700"
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {qualityAssessment ? `Score: ${qualityAssessment.overallScore}` : "Quality"}
            </button>
            <button
              type="button"
              onClick={() => setShowLedger((v) => !v)}
              disabled={detection.length === 0 && changeLedger.length === 0}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 ${
                showLedger
                  ? "border-[#0050cb] text-[#0050cb] bg-blue-50/40"
                  : "border-slate-200 dark:border-slate-700"
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              What changed{changeLedger.length ? ` (${changeLedger.length})` : ""}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveApprovedStyle()}
              disabled={savingStyle || !refinedText.trim()}
              title="Append this approved output to the selected Creator Voice profile and re-learn its style"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 text-xs font-medium disabled:opacity-40"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              {savingStyle ? "Saving..." : "Save as approved style"}
            </button>
          </div>
        </div>

        {/* Contextual Secondary Toolbar Row */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-2 flex flex-wrap items-center gap-2">
          {activeToolbar === "edit" && (
            <>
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
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Upload className="w-3.5 h-3.5" /> Upload TXT/DOCX
              </button>
              <button
                type="button"
                onClick={() => setShowImportModal((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <BookOpen className="w-3.5 h-3.5" /> Import Saved
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-xs disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" /> Undo
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-xs disabled:opacity-40"
              >
                <Redo2 className="w-3.5 h-3.5" /> Redo
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium"
              >
                <Copy className="w-3.5 h-3.5" /> Copy
              </button>
              <button
                type="button"
                onClick={handleSaveManualEdits}
                disabled={saving}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> {saving ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" /> Export
              </button>
              <button
                type="button"
                onClick={() => setShowVersionsDrawer((v) => !v)}
                disabled={!currentProject || currentProject.versions.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                <History className="w-3.5 h-3.5" /> Versions ({currentProject?.versions.length ?? 0})
              </button>
              <button
                type="button"
                onClick={handleNewDraft}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium"
              >
                <PlusCircle className="w-3.5 h-3.5" /> New
              </button>
            </>
          )}

          {activeToolbar === "humanize" && (
            <>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-slate-500">Tone:</span>
                <select
                  value={humanizeTone}
                  onChange={(e) => setHumanizeTone(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                >
                  {HUMANIZE_TONES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-slate-500">Language:</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                >
                  {OUTPUT_LANGUAGES.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={Boolean(loadingAction)}
                onClick={() => void runAction("HUMANIZE", { previewMode: true })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0050cb]/10 text-[#0050cb] hover:bg-[#0050cb]/20 px-3 py-1.5 text-xs font-semibold"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {selectionState ? "Humanize Selected Text" : "Humanize Full Text"}
              </button>
            </>
          )}

          {activeToolbar === "improve" && (
            <>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                {TEXT_REFINEMENT_MODES.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={Boolean(loadingAction)}
                onClick={() => void runAction("IMPROVE", { previewMode: true })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-3 py-1.5 text-xs font-semibold"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {selectionState ? "Improve Selected Text" : "Improve Full Text"}
              </button>
              <button
                type="button"
                disabled={Boolean(loadingAction)}
                onClick={() => void runAction("REFINE")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:border-[#0050cb]"
              >
                <Wand2 className="w-3.5 h-3.5" />
                Full 7-Stage Refine &amp; Save Version
              </button>
            </>
          )}

          {activeToolbar === "rewrite" && (
            <div className="flex flex-wrap gap-1.5">
              {REWRITE_ACTIONS.map((qa) => (
                <button
                  key={qa.action}
                  type="button"
                  disabled={Boolean(loadingAction)}
                  onClick={() => void runAction(qa.action)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-[#0050cb] hover:text-[#0050cb] px-2.5 py-1 text-xs font-medium transition disabled:opacity-50"
                >
                  {loadingAction === qa.action ? "Working..." : qa.label}
                </button>
              ))}
            </div>
          )}

          {activeToolbar === "ai-tools" && (
            <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Project Title</label>
                <input
                  type="text"
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  placeholder="e.g., NEET 2027 Launch"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Content Type</label>
                <select
                  value={contentType}
                  onChange={(e) => setContentType(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                >
                  {TEXT_CONTENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Platform</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                >
                  {TEXT_PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Creator Voice Profile</label>
                <select
                  value={creatorVoiceId}
                  onChange={(e) => setCreatorVoiceId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                >
                  <option value="">None (Standard)</option>
                  {voiceProfiles.map((vp) => (
                    <option key={vp.id} value={vp.id}>{vp.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Target Audience</label>
                <input
                  type="text"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Length &amp; AI Provider</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={targetLength}
                    onChange={(e) => setTargetLength(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                  >
                    {TEXT_LENGTH_OPTIONS.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                  <select
                    value={preferredProvider}
                    onChange={(e) => setPreferredProvider(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                  >
                    <option value="">Auto AI</option>
                    {textProviders.map((p) => (
                      <option key={`${p.provider}-${p.modelId}`} value={p.provider}>{p.displayName}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="sm:col-span-2 flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] text-slate-500 mb-0.5">Custom Instructions</label>
                  <input
                    type="text"
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="Optional specific guidance..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs cursor-pointer shrink-0">
                  <input type="checkbox" checked={seoMode} onChange={(e) => setSeoMode(e.target.checked)} className="rounded text-[#0050cb]" />
                  SEO
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Preview / Apply / Regenerate Banner when Humanize or Improve finishes */}
      {pendingPreview && (
        <div className="rounded-xl border-2 border-[#0050cb]/40 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0050cb]">
              {pendingPreview.action === "HUMANIZE" ? "Humanized Preview" : "Improved Preview"}
              {pendingPreview.isSelection ? " (Selected Text)" : ""}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={applyPendingPreview}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0050cb] text-white px-3 py-1 text-xs font-semibold"
              >
                <Check className="w-3.5 h-3.5" /> Apply
              </button>
              <button
                type="button"
                disabled={Boolean(loadingAction)}
                onClick={() => void runAction(pendingPreview.action, { previewMode: true })}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white dark:bg-slate-800 px-3 py-1 text-xs font-medium"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Regenerate
              </button>
              <button
                type="button"
                onClick={() => setPendingPreview(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
              >
                <X className="w-3.5 h-3.5" /> Discard
              </button>
            </div>
          </div>
          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3 text-sm whitespace-pre-wrap max-h-48 overflow-y-auto">
            {pendingPreview.resultText}
          </div>
        </div>
      )}

      {/* Authenticity Report: what was checked / found / changed (§6) + detection (§1) */}
      {showLedger && (detection.length > 0 || changeLedger.length > 0) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <ListChecks className="w-3.5 h-3.5 text-[#0050cb]" />
              Authenticity Report
            </span>
            <button type="button" onClick={() => setShowLedger(false)} className="text-xs text-slate-500">
              Close
            </button>
          </div>

          {detection.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-amber-600 flex items-center gap-1">
                <ScanSearch className="w-3.5 h-3.5" /> Detected in your input ({detection.length})
              </div>
              <ul className="space-y-1">
                {detection.map((d, i) => (
                  <li key={i} className="text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{d.type}:</span>{" "}
                    {d.excerpt ? <em>“{d.excerpt}” — </em> : null}
                    {d.why}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {changeLedger.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                What was checked → found → changed
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="py-1 pr-2 font-medium">Checked</th>
                      <th className="py-1 pr-2 font-medium">Found</th>
                      <th className="py-1 font-medium">Changed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changeLedger.map((l, i) => (
                      <tr key={i} className="border-t border-slate-100 dark:border-slate-800 align-top">
                        <td className="py-1 pr-2 text-slate-700 dark:text-slate-300">{l.check}</td>
                        <td className="py-1 pr-2 text-slate-500">{l.found}</td>
                        <td className="py-1 text-slate-700 dark:text-slate-300">{l.changed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Inline Version History Drawer */}
      {showVersionsDrawer && currentProject && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-[#0050cb]" />
              Version History — {currentProject.title}
            </span>
            <button type="button" onClick={() => setShowVersionsDrawer(false)} className="text-xs text-slate-500">
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
            {currentProject.versions.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">v{v.versionNumber}: {v.label}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {v.provider || v.stage} • {new Date(v.createdAt).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={restoringVersionId === v.id}
                  onClick={() => void handleRestoreVersion(v.id)}
                  className="shrink-0 inline-flex items-center gap-1 rounded-md border border-[#0050cb]/40 text-[#0050cb] px-2.5 py-1 text-[11px] font-semibold"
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Import from AI Studio Scripts or Saved Projects</span>
            <button type="button" onClick={() => setShowImportModal(false)} className="text-xs text-slate-500">Close</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto">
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
                className="text-left p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#0050cb] text-xs"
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
                className="text-left p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#0050cb] text-xs"
              >
                <div className="font-medium truncate">{p.title}</div>
                <div className="text-[11px] text-slate-500">v{p.currentVersionNumber} • {p.contentType}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* DISTRACTION-FREE MAIN EDITOR WORKSPACE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={showQualityPanel ? "lg:col-span-8 space-y-2" : "lg:col-span-12 space-y-2"}>
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{language}</span>
              <span>•</span>
              <span>{mode}</span>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setViewMode("compare")}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
                  viewMode === "compare" ? "bg-[#0050cb] text-white" : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Side-by-Side
              </button>
              <button
                type="button"
                onClick={() => setViewMode("refined")}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
                  viewMode === "refined" ? "bg-[#0050cb] text-white" : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Focus Editor
              </button>
            </div>
          </div>

          <div className={`grid gap-3 ${viewMode === "compare" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>
            {viewMode === "compare" && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    Original Text
                  </span>
                  <span className="text-[11px] text-slate-400">{originalText.split(/\s+/).filter(Boolean).length} words</span>
                </div>
                <textarea
                  ref={originalTextareaRef}
                  rows={17}
                  value={originalText}
                  onChange={(e) => setOriginalText(e.target.value)}
                  onSelect={(e) => captureSelection("original", e.currentTarget)}
                  placeholder="Paste your text or script here. Highlight any part and click Humanize or Improve..."
                  className="w-full flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0050cb]/25"
                />
              </div>
            )}

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[#0050cb] flex items-center gap-1.5">
                  <Columns2 className="w-3.5 h-3.5" />
                  Refined / Humanized Output
                </span>
                <span className="text-[11px] text-slate-400">
                  {refinedText.split(/\s+/).filter(Boolean).length} words
                  {lastMeta?.provider ? ` • ${lastMeta.provider}` : ""}
                </span>
              </div>
              {devanagariWarningCount > 0 && (
                <div className="mb-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                  Detected {devanagariWarningCount} Devanagari characters while Roman-only Hinglish is selected.
                </div>
              )}
              <textarea
                ref={refinedTextareaRef}
                rows={17}
                value={refinedText}
                onChange={(e) => updateRefinedWithHistory(e.target.value)}
                onSelect={(e) => captureSelection("refined", e.currentTarget)}
                placeholder="Your humanized and improved text appears here. You can edit directly or highlight a portion to refine further..."
                className="w-full flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0050cb]/25"
              />
            </div>
          </div>
        </div>

        {/* Collapsible Quality Assessment Panel */}
        {showQualityPanel && (
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <div>
                <h3 className="text-sm font-semibold">Content Quality Assessment</h3>
                <p className="text-[11px] text-slate-500">Editorial &amp; Brand Criteria</p>
              </div>
              {qualityAssessment && (
                <span className="text-xl font-bold text-[#0050cb]">{qualityAssessment.overallScore}/100</span>
              )}
            </div>
            {!qualityAssessment ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Run Humanize, Improve, or Refine to view quality scores and preserved facts.
              </p>
            ) : (
              <div className="space-y-2.5">
                {Object.entries(qualityAssessment.metrics).map(([key, item]) => (
                  <div key={key} className="space-y-1" title={item.reason}>
                    <div className="flex justify-between text-xs">
                      <span className="font-medium">
                        {QUALITY_METRIC_LABELS[key as QualityMetricKey] ?? key}
                      </span>
                      <span className="font-semibold">{item.score}/100</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full bg-[#0050cb] rounded-full" style={{ width: `${item.score}%` }} />
                    </div>
                  </div>
                ))}
                <p className="pt-1 text-[10px] leading-snug text-slate-400">{qualityAssessment.disclaimer}</p>
                {stageAnalysis?.languageValidation && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{stageAnalysis.languageValidation.notes}</span>
                  </div>
                )}
                {qualityAssessment.issues.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                    <div className="text-xs font-semibold flex items-center gap-1 text-amber-600">
                      <AlertTriangle className="w-3.5 h-3.5" /> Issues ({qualityAssessment.issues.length})
                    </div>
                    {qualityAssessment.issues.slice(0, 4).map((iss, i) => (
                      <div key={i} className="text-[11px] text-slate-600 dark:text-slate-400">
                        • <strong>{iss.category}:</strong> {iss.suggestion}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
