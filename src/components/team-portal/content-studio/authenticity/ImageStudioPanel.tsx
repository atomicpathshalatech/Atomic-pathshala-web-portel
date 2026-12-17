"use client";

import React, { useRef, useState } from "react";
import { toast } from "sonner";
import {
  Upload,
  Sparkles,
  RefreshCw,
  ShieldCheck,
  Image as ImageIcon,
  Download,
  AlertCircle,
  Layers,
  Info,
  Wand2,
  Undo2,
  Check,
} from "lucide-react";
import {
  IMAGE_REFINEMENT_ACTIONS,
  ImageAnalysisReport,
  ImageMetadataInspection,
  ImageRefinementActionId,
  ThumbnailQualityReport,
} from "@/lib/ai-studio/authenticity/types";
import type {
  ImportableAssetRow,
  ProviderOption,
  RefinementProjectRow,
} from "./client-types";

interface ImageStudioPanelProps {
  mode: "THUMBNAIL" | "IMAGE";
  importableAssets: ImportableAssetRow[];
  imageProviders: ProviderOption[];
  onProjectUpdated: (project: RefinementProjectRow) => void;
}

export function ImageStudioPanel({
  mode,
  importableAssets,
  imageProviders,
  onProjectUpdated,
}: ImageStudioPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isThumbnail = mode === "THUMBNAIL";

  const [projectId, setProjectId] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [subject, setSubject] = useState("Chemistry");
  const [headlineText, setHeadlineText] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "1:1" | "9:16">(isThumbnail ? "16:9" : "1:1");
  const [preserveTemplate, setPreserveTemplate] = useState(false);
  const [requestedModifications, setRequestedModifications] = useState("");
  const [variationCount, setVariationCount] = useState(1);
  const [preferredProvider, setPreferredProvider] = useState("");
  const [selectedActions, setSelectedActions] = useState<ImageRefinementActionId[]>([
    "IMPROVE_COMPOSITION",
    "IMPROVE_CONTRAST",
    "IMPROVE_BRAND_CONSISTENCY",
  ]);

  const [originalImageUrl, setOriginalImageUrl] = useState<string>("");
  const [previousImageStack, setPreviousImageStack] = useState<string[]>([]);
  const [analysis, setAnalysis] = useState<ImageAnalysisReport | null>(null);
  const [qualityReport, setQualityReport] = useState<ThumbnailQualityReport | null>(null);
  const [updatedQualityReport, setUpdatedQualityReport] = useState<ThumbnailQualityReport | null>(null);
  const [metadata, setMetadata] = useState<ImageMetadataInspection | null>(null);
  const [refinedAssets, setRefinedAssets] = useState<
    Array<{ id: string; url: string; label: string; provider: string; model: string }>
  >([]);

  const [analyzing, setAnalyzing] = useState(false);
  const [refining, setRefining] = useState(false);

  const ONE_CLICK_IMPROVEMENTS: Array<{
    label: string;
    actions: ImageRefinementActionId[];
    hint: string;
  }> = [
    { label: "Improve Text Readability", actions: ["IMPROVE_READABILITY", "IMPROVE_TYPOGRAPHY"], hint: "Make text sharper, larger, and easier to read on small screens." },
    { label: "Improve Contrast", actions: ["IMPROVE_CONTRAST"], hint: "Increase foreground-to-background contrast." },
    { label: "Optimize Colors", actions: ["IMPROVE_COLOR_GRADING", "IMPROVE_BRAND_CONSISTENCY"], hint: "Harmonize color grading with Atomic Pathshala brand palette." },
    { label: "Improve Composition", actions: ["IMPROVE_COMPOSITION", "IMPROVE_SUBJECT_PLACEMENT"], hint: "Balance subject framing and negative space." },
    { label: "Make Text More Prominent", actions: ["IMPROVE_TYPOGRAPHY", "IMPROVE_VISUAL_HIERARCHY"], hint: "Make main headline bold and visually dominant." },
    { label: "Reduce Clutter", actions: ["REDUCE_CLUTTER", "REPLACE_GENERIC_ELEMENTS"], hint: "Remove distracting decorative elements and simplify background." },
    { label: "Improve Visual Hierarchy", actions: ["IMPROVE_VISUAL_HIERARCHY"], hint: "Create a clear 1-2-3 focal order: Subject -> Headline -> Brand." },
    { label: "Optimize for Mobile", actions: ["IMPROVE_MOBILE_VISIBILITY", "IMPROVE_READABILITY"], hint: "Ensure crisp legibility at 160px mobile thumbnail width." },
    {
      label: "AI Full Thumbnail Enhancement",
      actions: [
        "IMPROVE_COMPOSITION",
        "IMPROVE_CONTRAST",
        "IMPROVE_LIGHTING",
        "IMPROVE_TYPOGRAPHY",
        "IMPROVE_MOBILE_VISIBILITY",
        "REDUCE_CLUTTER",
        "IMPROVE_BRAND_CONSISTENCY",
      ],
      hint: "Comprehensive enhancement of lighting, contrast, typography, clutter reduction, and mobile clarity.",
    },
  ];

  const toggleAction = (id: ImageRefinementActionId) => {
    setSelectedActions((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const runAnalysis = async (params: { file?: File; existingAssetId?: string }) => {
    setAnalyzing(true);
    try {
      const fd = new FormData();
      if (params.file) fd.append("file", params.file);
      if (params.existingAssetId) fd.append("existingAssetId", params.existingAssetId);
      if (topic) fd.append("topic", topic);
      if (subject) fd.append("subject", subject);
      fd.append("isThumbnail", isThumbnail ? "true" : "false");
      if (projectId) fd.append("projectId", projectId);

      const res = await fetch("/api/team/content-studio/authenticity/image/analyze", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Image analysis failed");

      setOriginalImageUrl(json.data.originalImageUrl);
      setAnalysis(json.data.analysis);
      setQualityReport(json.data.thumbnailQualityReport);
      setMetadata(json.data.metadata);
      if (json.data.project) {
        setProjectId(json.data.project.id);
        onProjectUpdated(json.data.project);
      }
      toast.success("Image analyzed successfully");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to analyze image");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void runAnalysis({ file });
    }
    e.target.value = "";
  };

  const handleRefine = async (
    forceVariations?: number,
    overrideActions?: ImageRefinementActionId[],
    overrideHint?: string
  ) => {
    if (!originalImageUrl && !topic.trim()) {
      toast.error("Upload/import an image or enter a topic first.");
      return;
    }
    setRefining(true);
    try {
      const actionsToRun = overrideActions && overrideActions.length > 0 ? overrideActions : selectedActions;
      const count = forceVariations ?? (actionsToRun.includes("CREATE_VARIATIONS") ? Math.max(2, variationCount) : variationCount);
      const combinedHint = [requestedModifications.trim(), overrideHint].filter(Boolean).join(" ");
      const res = await fetch("/api/team/content-studio/authenticity/image/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          originalImageUrl: originalImageUrl || undefined,
          actions: actionsToRun,
          preserveTemplate,
          requestedModifications: combinedHint || undefined,
          topic: topic.trim() || undefined,
          subject,
          headlineText: headlineText.trim() || undefined,
          variationCount: count,
          aspectRatio,
          preferredProvider: preferredProvider || undefined,
          analysis: analysis || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Refinement failed");

      setRefinedAssets(json.data.refinedAssets || []);
      if (json.data.updatedQualityReport) {
        setUpdatedQualityReport(json.data.updatedQualityReport);
      }
      if (json.data.project) {
        setProjectId(json.data.project.id);
        onProjectUpdated(json.data.project);
      }
      toast.success(`Generated ${json.data.refinedAssets?.length || 1} improved output(s)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to refine image");
    } finally {
      setRefining(false);
    }
  };

  const handleApplyRefinedAsCurrent = (url: string) => {
    if (originalImageUrl) {
      setPreviousImageStack((prev) => [...prev, originalImageUrl]);
    }
    setOriginalImageUrl(url);
    if (updatedQualityReport) {
      setQualityReport(updatedQualityReport);
      setUpdatedQualityReport(null);
    }
    setRefinedAssets([]);
    toast.success("Applied refined image as current base");
  };

  const handleUndoImage = () => {
    if (previousImageStack.length === 0) return;
    const prev = previousImageStack[previousImageStack.length - 1]!;
    setPreviousImageStack((s) => s.slice(0, -1));
    setOriginalImageUrl(prev);
    toast.success("Reverted to previous image");
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* LEFT: Controls */}
      <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 h-fit">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {isThumbnail ? "Thumbnail Studio Controls" : "Image Refinement Controls"}
          </h3>
          <span className="text-[11px] text-[#0050cb] font-medium">Analyze First</span>
        </div>

        <div className="space-y-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={analyzing}
            onClick={() => fileInputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-[#0050cb]/40 hover:border-[#0050cb] bg-blue-50/40 dark:bg-blue-950/20 px-4 py-3 text-xs font-semibold text-[#0050cb] transition"
          >
            {analyzing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {analyzing ? "Analyzing Image..." : isThumbnail ? "Upload Thumbnail / Teacher Photo" : "Upload Image to Analyze & Refine"}
          </button>

          {importableAssets.length > 0 && (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Or Import Existing Studio Asset</label>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) void runAnalysis({ existingAssetId: e.target.value });
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="">Select generated thumbnail or image...</option>
                {importableAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title || a.assetType} {a.project?.title ? `(${a.project.title})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Topic / Concept</label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Organic Chemistry GOC"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              <option value="Chemistry">Chemistry (Green)</option>
              <option value="Physics">Physics (Blue)</option>
              <option value="Biology">Biology (Purple)</option>
              <option value="General">General NEET / Boards</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Headline Text</label>
            <input
              type="text"
              value={headlineText}
              onChange={(e) => setHeadlineText(e.target.value)}
              placeholder="2-5 bold words max"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Aspect Ratio</label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as "16:9" | "1:1" | "9:16")}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              <option value="16:9">16:9 (YouTube Thumbnail)</option>
              <option value="1:1">1:1 (Square Post)</option>
              <option value="9:16">9:16 (Shorts / Reel)</option>
            </select>
          </div>
        </div>

        {/* Template Preservation Toggle */}
        <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={preserveTemplate}
            onChange={(e) => setPreserveTemplate(e.target.checked)}
            className="mt-0.5 rounded text-[#0050cb]"
          />
          <div>
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Keep template exactly the same</div>
            <div className="text-[11px] text-slate-500">
              Preserves layout, typography structure, subject, text &amp; logo positions; only updates requested colors, contrast, or lighting.
            </div>
          </div>
        </label>

        {/* 15 Refinement Actions */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            Refinement Actions ({selectedActions.length} selected)
          </label>
          <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto p-1">
            {IMAGE_REFINEMENT_ACTIONS.map((act) => {
              const active = selectedActions.includes(act.id);
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => toggleAction(act.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium border transition ${
                    active
                      ? "bg-[#0050cb] text-white border-[#0050cb]"
                      : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-[#0050cb]"
                  }`}
                >
                  {act.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Specific Creative Direction / Color Changes
          </label>
          <textarea
            rows={2}
            value={requestedModifications}
            onChange={(e) => setRequestedModifications(e.target.value)}
            placeholder="e.g., Dark blue background, crisp white headline, subtle rim light on teacher..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Variations</label>
            <select
              value={variationCount}
              onChange={(e) => setVariationCount(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              <option value={1}>1 Refined Output</option>
              <option value={2}>2 Variations</option>
              <option value={3}>3 Variations</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Image Provider</label>
            <select
              value={preferredProvider}
              onChange={(e) => setPreferredProvider(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
            >
              <option value="">Auto Router</option>
              {imageProviders.map((p) => (
                <option key={`${p.provider}-${p.modelId}`} value={p.provider}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={refining}
            onClick={() => handleRefine()}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0050cb] hover:bg-[#0040a8] disabled:opacity-60 text-white px-4 py-2.5 text-xs font-semibold"
          >
            {refining ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {refining ? "Refining..." : "Apply Refinement"}
          </button>
          <button
            type="button"
            disabled={refining}
            onClick={() => handleRefine(3)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#0050cb] text-[#0050cb] hover:bg-blue-50 dark:hover:bg-blue-950/30 px-3 py-2.5 text-xs font-semibold"
          >
            <Layers className="w-4 h-4" />
            3 Variations
          </button>
        </div>
      </div>

      {/* RIGHT: Preview + One-Click AI Improvements + Analysis + Quality Report */}
      <div className="xl:col-span-8 space-y-4">
        {/* Actionable AI Improvement Controls */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-[#0050cb]" />
              One-Click AI Thumbnail Improvements
            </h3>
            <span className="text-[11px] text-slate-500">
              Upload → Analyze → Score → AI Improve → Before vs After → Apply
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ONE_CLICK_IMPROVEMENTS.map((btn) => (
              <button
                key={btn.label}
                type="button"
                disabled={refining || (!originalImageUrl && !topic.trim())}
                onClick={() => void handleRefine(1, btn.actions, btn.hint)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition disabled:opacity-45 ${
                  btn.label === "AI Full Thumbnail Enhancement"
                    ? "bg-[#0050cb] text-white border-[#0050cb] hover:bg-[#0040a8]"
                    : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-[#0050cb] hover:text-[#0050cb]"
                }`}
              >
                {refining ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Before vs After Visual Comparison */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#0050cb]" />
              Before vs After Preview
            </h3>
            {previousImageStack.length > 0 && (
              <button
                type="button"
                onClick={handleUndoImage}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium"
              >
                <Undo2 className="w-3.5 h-3.5" /> Undo Apply
              </button>
            )}
          </div>

          {!originalImageUrl && refinedAssets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 py-14 text-center text-xs text-slate-500">
              Upload a thumbnail or image on the left to run visual analysis, inspect metadata, and generate AI-improved designs.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {originalImageUrl && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-600 dark:text-slate-400">Before (Current Base)</span>
                    {qualityReport && (
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Score: {qualityReport.overallScore}/100
                      </span>
                    )}
                  </div>
                  <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={originalImageUrl} alt="Original upload" className="w-full h-auto object-contain max-h-72 mx-auto" />
                  </div>
                </div>
              )}

              {refinedAssets.map((asset, idx) => (
                <div key={asset.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0050cb]">
                      After: {asset.label}
                      {idx === 0 && updatedQualityReport
                        ? ` (New Score: ${updatedQualityReport.overallScore}/100)`
                        : ""}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApplyRefinedAsCurrent(asset.url)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 text-[11px] font-semibold"
                      >
                        <Check className="w-3 h-3" /> Apply
                      </button>
                      <button
                        type="button"
                        disabled={refining}
                        onClick={() => void handleRefine()}
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-[#0050cb]"
                      >
                        <RefreshCw className="w-3 h-3" /> Regenerate
                      </button>
                      <a
                        href={asset.url}
                        download
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-[#0050cb]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </a>
                    </div>
                  </div>
                  <div className="rounded-lg overflow-hidden border-2 border-[#0050cb]/40 bg-slate-100 dark:bg-slate-950">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={asset.url} alt={asset.label} className="w-full h-auto object-contain max-h-72 mx-auto" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quality Report + Image Analysis + Metadata */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {qualityReport && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#0050cb]" />
                  Thumbnail Quality Report
                </h4>
                <span className="text-lg font-bold text-[#0050cb]">{qualityReport.overallScore}/100</span>
              </div>
              <p className="text-[11px] text-slate-500 bg-slate-50 dark:bg-slate-800/60 p-2 rounded-lg">
                {qualityReport.disclaimer}
              </p>
              {(qualityReport.excessiveTextWarning || qualityReport.clutterWarning) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-lg border border-amber-200">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {qualityReport.excessiveTextWarning ? "Flagged: Excessive text reducing mobile readability. " : ""}
                      {qualityReport.clutterWarning ? "Flagged: Background clutter or distracting decorative elements." : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={refining}
                    onClick={() =>
                      void handleRefine(
                        1,
                        ["REDUCE_CLUTTER", "IMPROVE_READABILITY", "IMPROVE_MOBILE_VISIBILITY", "REPLACE_GENERIC_ELEMENTS"],
                        "Fix flagged text overcrowding and background clutter while preserving template/branding."
                      )
                    }
                    className="rounded-md bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 text-[11px] font-semibold"
                  >
                    Fix Flagged Issues with AI
                  </button>
                </div>
              )}
              {(qualityReport.misleadingClaimWarning || qualityReport.repetitiveTemplateWarning) && (
                <div className="flex items-start gap-2 text-xs text-rose-800 bg-rose-50 dark:bg-rose-950/30 p-2.5 rounded-lg border border-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {qualityReport.misleadingClaimWarning
                      ? "Flagged: the image may contain misleading or overpromising claims — review before publishing. "
                      : ""}
                    {qualityReport.repetitiveTemplateWarning
                      ? "Flagged: this looks like a repeated template — consider a fresher, more original layout."
                      : ""}
                  </span>
                </div>
              )}
              <div className="space-y-2">
                {Object.entries(qualityReport.scores).map(([k, v]) => (
                  <div key={k} className="space-y-0.5">
                    <div className="flex justify-between text-xs">
                      <span className="capitalize font-medium">{k.replace(/([A-Z])/g, " $1")}</span>
                      <span className="font-semibold">{v.score}/100</span>
                    </div>
                    <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-[#0050cb] rounded-full" style={{ width: `${v.score}%` }} />
                    </div>
                    <p className="text-[11px] text-slate-500">{v.reason}</p>
                  </div>
                ))}
              </div>
              {qualityReport.actionableSuggestions.length > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-semibold mb-1">Actionable Suggestions</div>
                  <ul className="list-disc pl-4 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    {qualityReport.actionableSuggestions.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {(analysis || metadata) && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              {analysis && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">Visual &amp; Composition Analysis</h4>
                  <div className="text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
                    <p><strong>Subject:</strong> {analysis.mainSubject} ({analysis.subjectPlacement})</p>
                    <p><strong>Background:</strong> {analysis.backgroundDescription}</p>
                    <p><strong>Layout:</strong> {analysis.layoutSummary}</p>
                    <p><strong>Lighting &amp; Contrast:</strong> {analysis.lightingAssessment} • {analysis.contrastAssessment}</p>
                    <p><strong>Mobile Readability:</strong> {analysis.mobileReadabilityNotes}</p>
                    {analysis.compositionProblems.length > 0 && (
                      <div>
                        <strong>Issues Found:</strong>
                        <ul className="list-disc pl-4 mt-0.5 text-amber-700 dark:text-amber-400">
                          {analysis.compositionProblems.map((p, i) => <li key={i}>{p}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {metadata && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <h4 className="text-xs font-semibold flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                    <Info className="w-3.5 h-3.5 text-[#0050cb]" />
                    Image Metadata &amp; Provenance Inspection
                  </h4>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                    <p>
                      Format: <strong>{metadata.format}</strong> • Dimensions:{" "}
                      <strong>{metadata.width && metadata.height ? `${metadata.width}×${metadata.height}` : "Unavailable"}</strong>
                      {metadata.aspectRatio ? ` (${metadata.aspectRatio})` : ""} • Size: {(metadata.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                    <p>
                      EXIF: {metadata.hasExif ? "Present" : "Not present"} • XMP/PNG Text:{" "}
                      {metadata.hasXmpOrPngText ? "Present" : "Not present"}
                    </p>
                    <p className="text-slate-500 italic">{metadata.provenanceNote}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
