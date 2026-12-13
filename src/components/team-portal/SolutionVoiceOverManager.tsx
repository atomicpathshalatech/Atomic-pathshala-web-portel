"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Mic, Upload, Trash2, Clock, Loader2 } from "lucide-react";
import { uploadFileToR2 } from "@/lib/storage/upload-client";

/**
 * §6 — Admin widget to attach a teacher's real voice-over to a question's
 * solution. The backend (PUT/PATCH/DELETE /api/team/questions/[id]/solution-audio)
 * records the URL + sync offset; students then hear this instead of the AI
 * narrator (SolutionSpeechPlayer resolves "uploaded" mode when a URL exists).
 *
 * The audio file goes browser → R2 directly via the presigned-upload flow,
 * exactly like ThumbnailUploader, so a large recording never passes through the
 * Next.js server. Visibility is PUBLIC because the student player loads it with
 * a plain <audio src>, which cannot send an auth header; the R2 key is
 * unguessable, matching how thumbnails are already served.
 */

const ACCEPTED_EXT = [".mp3", ".wav", ".flac"];
const ACCEPTED_MIME = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/flac", "audio/x-flac"];
const MAX_BYTES = 50 * 1024 * 1024; // 50 MB — comfortable for a per-question recording

function looksLikeAudio(file: File): boolean {
  const name = file.name.toLowerCase();
  if (ACCEPTED_EXT.some((e) => name.endsWith(e))) return true;
  return ACCEPTED_MIME.includes(file.type);
}

/** Reads an audio file's duration (seconds) without adding it to the DOM. */
function measureDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      const d = Number.isFinite(audio.duration) ? Math.round(audio.duration) : null;
      resolve(d);
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    audio.src = url;
  });
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({} as any));
  return body?.error || body?.message || fallback;
}

export function SolutionVoiceOverManager({
  questionId,
  initialUrl,
  initialOffsetMs,
  initialDurationSec,
}: {
  questionId: string;
  initialUrl: string | null;
  initialOffsetMs: number;
  initialDurationSec: number | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(initialUrl);
  const [durationSec, setDurationSec] = useState<number | null>(initialDurationSec);
  const [offsetMs, setOffsetMs] = useState<number>(initialOffsetMs || 0);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [savingOffset, setSavingOffset] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function handleFile(file: File) {
    if (!looksLikeAudio(file)) {
      toast.error("Voice-over must be an .mp3, .wav or .flac file.");
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error(`That file is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is 50 MB.`);
      return;
    }

    setUploading(true);
    setProgress(0);
    try {
      const measured = await measureDuration(file);

      const result = await uploadFileToR2(file, {
        prefix: "solutions",
        fileType: "DOCUMENT",
        visibility: "PUBLIC",
        entityId: questionId,
        onProgress: setProgress,
      });

      if (!result.url) {
        toast.error("Upload finished but no playable URL came back. Try again.");
        return;
      }

      const res = await fetch(`/api/team/questions/${questionId}/solution-audio`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileUrl: result.url,
          mimeType: file.type || undefined,
          filename: file.name,
          durationSec: measured ?? undefined,
          offsetMs,
        }),
      });

      if (!res.ok) {
        toast.error(await readError(res, "Could not save the voice-over."));
        return;
      }

      setUrl(result.url);
      setDurationSec(measured);
      toast.success("Voice-over saved. Students will now hear this instead of the AI narrator.");
    } catch (err) {
      console.error("[voice-over] upload failed:", err);
      toast.error(err instanceof Error ? err.message : "Upload failed. Try again.");
    } finally {
      setUploading(false);
    }
  }

  async function saveOffset() {
    setSavingOffset(true);
    try {
      const res = await fetch(`/api/team/questions/${questionId}/solution-audio`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offsetMs }),
      });
      if (!res.ok) {
        toast.error(await readError(res, "Could not save the offset."));
        return;
      }
      toast.success("Sync offset saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the offset.");
    } finally {
      setSavingOffset(false);
    }
  }

  async function remove() {
    if (!confirm("Remove this voice-over? Students will fall back to the AI narrator.")) return;
    setRemoving(true);
    try {
      const res = await fetch(`/api/team/questions/${questionId}/solution-audio`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(await readError(res, "Could not remove the voice-over."));
        return;
      }
      setUrl(null);
      setDurationSec(null);
      setOffsetMs(0);
      toast.success("Voice-over removed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the voice-over.");
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Mic className="w-4 h-4 text-blue-600" />
        <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
          Teacher Voice-Over (Solution)
        </span>
        {url ? (
          <span className="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
            Active
          </span>
        ) : (
          <span className="ml-auto text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300">
            AI narrator
          </span>
        )}
      </div>

      {url && (
        <div className="space-y-3">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio controls src={url} className="w-full h-10" preload="metadata" />

          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3" /> Sync offset (ms)
              </label>
              <input
                type="number"
                step={50}
                value={offsetMs}
                onChange={(e) => setOffsetMs(Number(e.target.value) || 0)}
                className="w-28 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <button
              type="button"
              onClick={saveOffset}
              disabled={savingOffset}
              className="px-3 min-h-11 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition inline-flex items-center gap-1.5"
            >
              {savingOffset && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save offset
            </button>
            {durationSec != null && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 self-center">
                Length: {Math.floor(durationSec / 60)}:{String(durationSec % 60).padStart(2, "0")}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Positive offset delays the voice relative to the video; negative starts it earlier.
          </p>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={[...ACCEPTED_EXT, ...ACCEPTED_MIME].join(",")}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow re-picking the same file
          if (file) void handleFile(file);
        }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="px-4 min-h-11 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm disabled:opacity-50 transition inline-flex items-center gap-1.5"
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {uploading ? `Uploading ${progress}%` : url ? "Replace voice-over" : "Upload voice-over"}
        </button>

        {url && !uploading && (
          <button
            type="button"
            onClick={remove}
            disabled={removing}
            className="px-3 min-h-11 rounded-xl border border-rose-200 dark:border-rose-900/50 text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50 transition inline-flex items-center gap-1.5"
          >
            {removing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Remove
          </button>
        )}
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Accepts .mp3, .wav or .flac (up to 50 MB). When set, "Play Solution" uses this recording and
        mutes the AI narrator.
      </p>
    </div>
  );
}
