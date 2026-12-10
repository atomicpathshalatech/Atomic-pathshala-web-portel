/**
 * Teacher solution voice-over (§6) — pure helpers shared by the solution player
 * (client) and the upload endpoint (server). No DB / server-only imports, so it
 * is safe to import from a "use client" component and to unit-test directly.
 */

export const ACCEPTED_AUDIO_EXTENSIONS = [".mp3", ".wav", ".flac"] as const;

export const ACCEPTED_AUDIO_MIME = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/flac",
  "audio/x-flac",
];

/** Whether a file is an accepted voice-over format (.mp3/.wav/.flac). A match on
 * EITHER the extension or the MIME type is enough (browsers disagree on MIME). */
export function isAcceptedAudio(filename?: string | null, mimeType?: string | null): boolean {
  const name = (filename ?? "").toLowerCase().trim();
  const mime = (mimeType ?? "").toLowerCase().trim();
  const extOk = ACCEPTED_AUDIO_EXTENSIONS.some((ext) => name.endsWith(ext));
  const mimeOk = mime.length > 0 && ACCEPTED_AUDIO_MIME.includes(mime);
  return extOk || mimeOk;
}

/** The sync offset, in ms, clamped to a sane ±10-minute window. Non-finite → 0. */
export const MAX_AUDIO_OFFSET_MS = 10 * 60 * 1000;
export function clampOffsetMs(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(-MAX_AUDIO_OFFSET_MS, Math.min(MAX_AUDIO_OFFSET_MS, Math.round(v)));
}

export type SolutionAudio = { audioUrl?: string | null; offsetMs?: number | null };

/**
 * Which solution playback to use: the teacher's uploaded voice when one is set,
 * otherwise the built-in browser narrator (current fallback). This is the §6.3
 * rule in one place so the player and tests agree.
 */
export function resolveSolutionPlaybackMode(audio?: SolutionAudio | null): "uploaded" | "narrator" {
  return audio?.audioUrl && audio.audioUrl.trim().length > 0 ? "uploaded" : "narrator";
}
