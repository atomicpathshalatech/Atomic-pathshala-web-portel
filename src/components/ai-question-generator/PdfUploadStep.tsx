"use client";

import React, { useState, useRef, useMemo } from "react";
import {
  Upload,
  FileText,
  AlertCircle,
  X,
  Image as ImageIcon,
  CheckSquare,
  Square,
  Sparkles,
  BookOpen,
  Plus,
} from "lucide-react";
import { toast } from "sonner";

/** One processed source PDF in a multi-PDF generation session. */
export interface AiSourceItem {
  sourcePdfId: string;
  fileName: string;
  pageCount: number;
  detectedTopics: string[];
  imagesCount: number;
  /** NCERT | NCERT_EXEMPLAR | NEET_PYQ | JEE_PYQ | MODULE | REFERENCE */
  role: string;
  isDuplicate?: boolean;
}

/** Source roles, ordered by the NCERT → Exemplar → PYQ → module content hierarchy. */
export const SOURCE_ROLES: Array<{ value: string; label: string }> = [
  { value: "NCERT", label: "NCERT Textbook" },
  { value: "NCERT_EXEMPLAR", label: "NCERT Exemplar" },
  { value: "NEET_PYQ", label: "NEET PYQ" },
  { value: "JEE_PYQ", label: "JEE Main PYQ" },
  { value: "MODULE", label: "Institute Module" },
  { value: "REFERENCE", label: "Reference / Other" },
];

interface Props {
  subject: string;
  chapter: string;
  onSubjectChange: (s: string) => void;
  onChapterChange: (c: string) => void;
  subjectsList: Array<{ id: string; name: string }>;
  chaptersList: Array<{ id: string; title: string }>;
  /** The processed source PDFs for this session (controlled by the parent). */
  sources: AiSourceItem[];
  onSourcesChange: (sources: AiSourceItem[]) => void;
  selectedTopics: string[];
  onSelectedTopicsChange: (topics: string[]) => void;
}

export function PdfUploadStep({
  subject,
  chapter,
  onSubjectChange,
  onChapterChange,
  subjectsList,
  chaptersList,
  sources,
  onSourcesChange,
  selectedTopics,
  onSelectedTopicsChange,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Union of every detected topic across all added sources.
  const allDetectedTopics = useMemo(() => {
    const set = new Set<string>();
    for (const s of sources) for (const t of s.detectedTopics) set.add(t);
    return Array.from(set);
  }, [sources]);

  const handleFileSelect = (selectedFile: File) => {
    if (!selectedFile.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Invalid file type. Please upload an educational PDF file.");
      return;
    }
    if (selectedFile.size > 30 * 1024 * 1024) {
      setUploadError("File size exceeds the 30MB limit.");
      return;
    }
    setFile(selectedFile);
    setUploadError(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileSelect(e.dataTransfer.files[0]);
    }
  };

  const handleProcessPdf = async () => {
    if (!file) return;
    if (!subject) {
      toast.error("Please select a Subject first.");
      return;
    }
    if (!chapter) {
      toast.error("Please select a Chapter first.");
      return;
    }
    // Default role: the first PDF is assumed NCERT, the rest "Reference" until changed.
    const defaultRole = sources.length === 0 ? "NCERT" : "REFERENCE";

    setUploading(true);
    setUploadError(null);
    setUploadProgress(20);

    const formData = new FormData();
    formData.append("file", file);
    formData.append("subject", subject);
    formData.append("chapter", chapter);

    try {
      setUploadProgress(50);
      const res = await fetch("/api/team/ai-questions/upload-pdf", {
        method: "POST",
        body: formData,
      });
      setUploadProgress(90);

      const json = await res.json();
      if (!json.success) {
        setUploadError(json.error || "Failed to process PDF.");
        toast.error(json.error || "Processing failed.");
        return;
      }

      setUploadProgress(100);

      const topics: string[] = json.data.detectedTopics?.map((t: any) => (typeof t === "string" ? t : t.topic)) || [];

      // Avoid adding the same source PDF twice in one session.
      if (sources.some((s) => s.sourcePdfId === json.data.sourcePdfId)) {
        toast.info("This PDF is already added to the session.");
      } else {
        const item: AiSourceItem = {
          sourcePdfId: json.data.sourcePdfId,
          fileName: json.data.fileName,
          pageCount: json.data.pageCount,
          detectedTopics: topics,
          imagesCount: json.data.images?.length || 0,
          role: defaultRole,
          isDuplicate: Boolean(json.data.isDuplicate),
        };
        onSourcesChange([...sources, item]);
        // Default-select any newly detected topics.
        const merged = Array.from(new Set([...selectedTopics, ...topics]));
        onSelectedTopicsChange(merged);
      }

      if (json.data.isDuplicate) {
        toast.info("This PDF was previously processed. Reusing existing source chunks & images!");
      } else {
        toast.success(`PDF added! ${json.data.pageCount} pages, ${topics.length} topics detected.`);
      }

      // Ready for the next file.
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err: any) {
      setUploadError("Network error during PDF processing.");
      toast.error("Failed to upload PDF.");
    } finally {
      setUploading(false);
    }
  };

  const removeSource = (sourcePdfId: string) => {
    const next = sources.filter((s) => s.sourcePdfId !== sourcePdfId);
    onSourcesChange(next);
    // Drop topics that only came from the removed source.
    const stillAvailable = new Set<string>();
    for (const s of next) for (const t of s.detectedTopics) stillAvailable.add(t);
    onSelectedTopicsChange(selectedTopics.filter((t) => stillAvailable.has(t)));
  };

  const changeRole = (sourcePdfId: string, role: string) => {
    onSourcesChange(sources.map((s) => (s.sourcePdfId === sourcePdfId ? { ...s, role } : s)));
  };

  const toggleTopic = (t: string) => {
    if (selectedTopics.includes(t)) {
      onSelectedTopicsChange(selectedTopics.filter((x) => x !== t));
    } else {
      onSelectedTopicsChange([...selectedTopics, t]);
    }
  };

  const handleSelectAll = () => onSelectedTopicsChange([...allDetectedTopics]);
  const handleClearAll = () => onSelectedTopicsChange([]);

  return (
    <div className="space-y-6">
      {/* 1. Subject & Chapter Constraints (Mandatory for PDF Mode) */}
      <div className="bg-slate-50 border border-slate-200 rounded-3xl p-6">
        <h3 className="text-sm font-black text-slate-800 mb-1 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-blue-600" />
          <span>Step 1: Constrain Subject &amp; Chapter</span>
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          The selected Subject and Chapter act as hard guardrails. The AI will not assign topics outside this chapter.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">
              Subject <span className="text-rose-500">*</span>
            </label>
            <select
              value={subject}
              onChange={(e) => {
                onSubjectChange(e.target.value);
                onChapterChange("");
              }}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-2xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
            >
              <option value="">-- Select Subject --</option>
              {subjectsList.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">
              Chapter <span className="text-rose-500">*</span>
            </label>
            <select
              value={chapter}
              onChange={(e) => onChapterChange(e.target.value)}
              disabled={!subject}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-2xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 disabled:opacity-50"
            >
              <option value="">-- Select Chapter --</option>
              {chaptersList.map((c) => (
                <option key={c.id} value={c.title}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 2. Drag & Drop Upload Zone (add as many PDFs as needed) */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
            <Upload className="w-4 h-4 text-blue-600" />
            <span>Step 2: Add Source Documents (multiple PDFs)</span>
          </h3>
          {sources.length > 0 && (
            <span className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1">
              {sources.length} source{sources.length > 1 ? "s" : ""} added
            </span>
          )}
        </div>

        {!file ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/20 rounded-3xl p-8 text-center cursor-pointer transition flex flex-col items-center justify-center gap-3"
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
              accept=".pdf"
              className="hidden"
            />
            <div className="w-12 h-12 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center">
              {sources.length > 0 ? <Plus className="w-6 h-6" /> : <Upload className="w-6 h-6" />}
            </div>
            <div>
              <p className="text-sm font-bold text-slate-800">
                {sources.length > 0 ? "Add another" : "Drag & Drop"} source PDF here, or{" "}
                <span className="text-blue-600 underline">browse</span>
              </p>
              <p className="text-xs text-slate-400 mt-1">
                NCERT, Exemplar, NEET/JEE PYQs, coaching modules, reference docs — add them all (up to 30MB each)
              </p>
            </div>
          </div>
        ) : (
          <div className="p-5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-black text-slate-900 line-clamp-1">{file.name}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {(file.size / (1024 * 1024)).toFixed(2)} MB · Ready to process
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleProcessPdf}
                disabled={uploading}
                className="px-4 py-2 bg-blue-600 hover:opacity-95 text-white font-bold text-xs rounded-xl shadow-md shadow-blue-500/20 active:scale-95 transition disabled:opacity-50"
              >
                {uploading ? "Analyzing & Segmenting..." : "Process & Add"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  setUploadError(null);
                }}
                disabled={uploading}
                className="p-2 hover:bg-slate-200 text-slate-500 rounded-xl transition"
                title="Remove this file"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Upload & Progress bar */}
        {uploading && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs text-slate-600 font-bold">
              <span>Segmenting pages, detecting diagrams &amp; topics...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
              <div className="bg-blue-600 h-full transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
            </div>
          </div>
        )}

        {/* Error notification */}
        {uploadError && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-2 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}
      </div>

      {/* 3. Added Sources List — each with its role (drives the content hierarchy) */}
      {sources.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
            <FileText className="w-4 h-4 text-blue-600" />
            <span>Added Sources ({sources.length})</span>
          </h3>
          <div className="space-y-2.5">
            {sources.map((s) => (
              <div
                key={s.sourcePdfId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-900 line-clamp-1">{s.fileName}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {s.pageCount} pages · {s.detectedTopics.length} topics · {s.imagesCount} figure(s)
                      {s.isDuplicate ? " · reused" : ""}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={s.role}
                    onChange={(e) => changeRole(s.sourcePdfId, e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] font-bold text-slate-800 outline-none focus:border-blue-500"
                    title="Source type — drives the NCERT → Exemplar → PYQ → module priority"
                  >
                    {SOURCE_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => removeSource(s.sourcePdfId)}
                    className="p-1.5 hover:bg-rose-100 text-slate-400 hover:text-rose-600 rounded-lg transition"
                    title="Remove this source"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Detected Topics Selection (aggregated across all sources) */}
      {sources.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4 shadow-sm animate-in fade-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-600" />
                <span>Detected Syllabus Topics (all sources)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedTopics.length} of {allDetectedTopics.length} topics selected for question generation.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSelectAll}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 px-3 py-1 bg-blue-50 rounded-lg"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="text-xs font-bold text-slate-500 hover:text-slate-700 px-3 py-1 bg-slate-100 rounded-lg"
              >
                Clear All
              </button>
            </div>
          </div>

          {allDetectedTopics.length === 0 ? (
            <p className="text-xs text-slate-500 italic p-4 text-center">
              No specific sub-topics identified automatically. Entire document text will be used as reference.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {allDetectedTopics.map((top) => {
                const isChecked = selectedTopics.includes(top);
                return (
                  <button
                    key={top}
                    type="button"
                    onClick={() => toggleTopic(top)}
                    className={`p-3 rounded-2xl border text-left text-xs transition flex items-center gap-2.5 ${
                      isChecked
                        ? "bg-blue-50/70 border-blue-400 text-blue-950 font-bold shadow-sm"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {isChecked ? (
                      <CheckSquare className="w-4 h-4 text-blue-600 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-300 shrink-0" />
                    )}
                    <span className="line-clamp-1">{top}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
