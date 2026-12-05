"use client";

import { useEffect, useState } from "react";
import type { CompletedClassAssets } from "@/components/schedule/CompletedClassModal";

/**
 * Class notes PDF (annotated board / original slides) for the recorded-class
 * page. Reads the same authoritative /api/schedule/[id]/assets endpoint the
 * old completed-class modal used; `fallbackPdfUrl` covers plain lectures
 * that only carry a slidesUrl.
 */
export function ClassNotesPanel({ classId, fallbackPdfUrl }: { classId: string; fallbackPdfUrl?: string | null }) {
  const [notes, setNotes] = useState<CompletedClassAssets["notes"] | null>(null);
  const [loading, setLoading] = useState(true);
  const [notesType, setNotesType] = useState<"annotated" | "original">("annotated");
  const [fullscreen, setFullscreen] = useState(false);
  const [isAndroidView, setIsAndroidView] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setIsAndroidView(/Android/i.test(navigator.userAgent));
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/schedule/${classId}/assets`);
        const json = await res.json();
        if (active && res.ok && json.success) {
          const notesData = json.data.notes;
          setNotes(notesData);
          if (notesData?.hasOriginalSlides && (notesData.originalPreviewUrl || notesData.originalDownloadUrl)) {
            setNotesType("original");
          }
        }
      } catch {
        // Falls through to fallbackPdfUrl / "unavailable".
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [classId]);

  const ready = notes?.status === "READY" ? notes : null;
  const hasTeacherUpload = Boolean(ready?.hasOriginalSlides && (ready.originalPreviewUrl || ready.originalDownloadUrl));
  const effectiveType = hasTeacherUpload ? "original" : notesType;

  const previewUrl =
    (ready &&
      (effectiveType === "original"
        ? ready.originalPreviewUrl || ready.originalDownloadUrl
        : ready.previewUrl || ready.downloadUrl)) ||
    fallbackPdfUrl ||
    null;
  const downloadUrl =
    (ready &&
      (effectiveType === "original"
        ? ready.originalDownloadUrl || ready.originalPreviewUrl
        : ready.downloadUrl || ready.previewUrl)) ||
    fallbackPdfUrl ||
    null;
  const filename =
    effectiveType === "original" ? notes?.originalFilename || "teacher_slide_notes.pdf" : notes?.filename || "class_notes.pdf";

  if (loading) {
    return <p className="text-xs text-slate-400 py-8 text-center">Loading notes…</p>;
  }

  if (!previewUrl) {
    const processing = notes?.status === "PROCESSING";
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <span className="material-symbols-outlined text-4xl text-slate-300 dark:text-slate-600">
          {processing ? "hourglass_top" : "description"}
        </span>
        <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
          {processing ? "Notes PDF is being generated…" : "Notes are not available for this class"}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        {hasTeacherUpload ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Teacher Slide Notes (शिक्षक नोट्स)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold">
            <span className="w-2 h-2 rounded-full bg-blue-500" />
            Whiteboard Notes (बोर्डवर्क PDF)
          </span>
        )}
        <div className="flex items-center gap-2">
          {!isAndroidView && (
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition"
            >
              <span className="material-symbols-outlined text-sm">fullscreen</span>
              Open Full
            </button>
          )}
          {downloadUrl && (
            <a
              href={downloadUrl}
              download={filename}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition"
            >
              <span className="material-symbols-outlined text-sm">download</span>
              Download
            </a>
          )}
        </div>
      </div>

      {isAndroidView ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-6 flex flex-col items-center justify-center text-center gap-3">
          <span className="material-symbols-outlined text-4xl text-rose-500">picture_as_pdf</span>
          <div className="space-y-1">
            <p className="text-sm font-bold text-slate-900 dark:text-white">{filename}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tap below to open or download the class notes PDF on your device.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold"
            >
              <span className="material-symbols-outlined text-sm">open_in_new</span>
              Open PDF
            </a>
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={filename}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
              >
                <span className="material-symbols-outlined text-sm">download</span>
                Download PDF
              </a>
            )}
          </div>
        </div>
      ) : (
        <iframe
          src={`${previewUrl}#toolbar=0&navpanes=0`}
          title="Class Notes PDF"
          className="w-full h-[60vh] min-h-[340px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
        />
      )}

      {fullscreen && (
        <div className="fixed inset-0 z-[120] bg-slate-950 flex flex-col">
          <div className="flex items-center justify-between gap-2 px-3 py-2 text-white">
            <span className="text-sm font-bold truncate">Class Notes</span>
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
              aria-label="Close notes"
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </div>
          <iframe src={`${previewUrl}#toolbar=1&navpanes=0`} title="Class Notes PDF (full)" className="flex-1 w-full border-0 bg-slate-800" />
        </div>
      )}
    </div>
  );
}
