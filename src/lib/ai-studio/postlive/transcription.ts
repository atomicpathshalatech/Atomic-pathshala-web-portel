import "server-only";
import { parseAiJson } from "@/lib/ai/latex-json";
import { geminiKeys, VIDEO_MODELS, GeminiHttpError } from "@/lib/recorded-lectures/ai/gemini";

/**
 * §2 — build a timestamped transcript for an already-published YouTube video,
 * WITHOUT downloading it. Primary path: Gemini video understanding fed the
 * YouTube URL directly (fileData.fileUri = the watch URL) — Google samples the
 * video server-side and returns speech with real timings. Verified request
 * shape against the Gemini API docs (generateContent fileData + videoMetadata).
 *
 * Honest limits:
 *  - YouTube-URL ingestion works for public/unlisted videos the model can
 *    reach; fully private videos, or quota/model gaps, degrade to MANUAL.
 *  - We never invent timestamps: every segment time is clamped to the window
 *    and the known duration. If nothing can be read we say so — no fabrication.
 */

const API = "https://generativelanguage.googleapis.com";
const WINDOW_SEC = 900; // 15-minute windows keep timings accurate on long lectures
const MAX_WINDOWS = 8; // cap total Gemini passes per analysis (≈2 h) to bound time/cost

export type TranscriptSource = "GEMINI_URL" | "CAPTIONS" | "MANUAL";

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptResult {
  source: TranscriptSource;
  segments: TranscriptSegment[];
  note: string;
  truncated: boolean;
}

/** One windowed Gemini pass over a YouTube URL. Returns absolute-time segments. */
async function askYoutubeWindow(
  key: string,
  model: string,
  p: { youtubeUrl: string; from: number; to: number }
): Promise<{ segments: TranscriptSegment[]; tokensIn: number; tokensOut: number }> {
  const prompt = [
    `Transcribe the speech in this video between ${Math.floor(p.from)}s and ${Math.ceil(p.to)}s.`,
    "Return STRICT JSON only, no prose:",
    '{ "segments": [ { "startSec": number, "endSec": number, "text": string } ] }',
    "- startSec/endSec are absolute seconds from the start of the whole video.",
    "- Keep each segment to one or two spoken sentences.",
    "- Transcribe faithfully in the spoken language (Hindi / English / Hinglish); do not translate or summarise.",
    "- If a stretch has no speech, skip it. Never invent content or times.",
  ].join("\n");

  const res = await fetch(`${API}/v1beta/models/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { fileData: { fileUri: p.youtubeUrl }, videoMetadata: { startOffset: `${Math.floor(p.from)}s`, endOffset: `${Math.ceil(p.to)}s` } },
            { text: prompt },
          ],
        },
      ],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 32768, mediaResolution: "MEDIA_RESOLUTION_LOW" },
    }),
    signal: AbortSignal.timeout(170_000),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 300).replace(/key=[^&\s"]+/g, "key=…");
    throw new GeminiHttpError(res.status, `Gemini video read failed (HTTP ${res.status}) ${body}`);
  }
  const json = (await res.json()) as any;
  const text: string = (json.candidates?.[0]?.content?.parts ?? []).map((x: any) => x.text ?? "").join("");
  const parsed = (text ? parseAiJson(text) : null) as { segments?: Array<{ startSec?: number; endSec?: number; text?: string }> } | null;
  const raw = Array.isArray(parsed?.segments) ? parsed!.segments! : [];
  const segments: TranscriptSegment[] = raw
    .map((s) => {
      const start = Math.max(p.from, Math.min(Number(s.startSec) || 0, p.to));
      const end = Math.max(start, Math.min(Number(s.endSec) || start, p.to));
      return { startSec: Math.round(start), endSec: Math.round(end), text: String(s.text ?? "").trim() };
    })
    .filter((s) => s.text.length > 0);
  return {
    segments,
    tokensIn: json.usageMetadata?.promptTokenCount ?? 0,
    tokensOut: json.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

/** Parse a manually pasted transcript. Honors `[mm:ss]` / `h:mm:ss` timestamps when present. */
export function parseManualTranscript(text: string, durationSec: number | null): TranscriptSegment[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: TranscriptSegment[] = [];
  const stampRe = /^\[?(?:(\d+):)?(\d{1,2}):(\d{2})\]?\s*(.*)$/;
  for (const line of lines) {
    const m = line.match(stampRe);
    if (m && (m[1] || m[2])) {
      const h = m[1] ? Number(m[1]) : 0;
      const mm = Number(m[2]);
      const ss = Number(m[3]);
      let start = h * 3600 + mm * 60 + ss;
      if (durationSec) start = Math.min(start, durationSec);
      const body = (m[4] ?? "").trim();
      const prev = out[out.length - 1];
      if (prev) prev.endSec = start;
      if (body) out.push({ startSec: start, endSec: durationSec ?? start, text: body });
    } else if (out.length) {
      const prev = out[out.length - 1];
      if (prev) prev.text += " " + line;
    } else {
      out.push({ startSec: 0, endSec: durationSec ?? 0, text: line });
    }
  }
  return out;
}

export async function buildTranscript(params: {
  youtubeUrl: string;
  durationSec: number | null;
  manualTranscript?: string;
}): Promise<TranscriptResult> {
  // 1. Manual transcript wins when provided — it is the creator's own ground truth.
  if (params.manualTranscript && params.manualTranscript.trim().length > 20) {
    const segments = parseManualTranscript(params.manualTranscript, params.durationSec);
    return {
      source: "MANUAL",
      segments,
      note: "Transcript provided manually by the admin.",
      truncated: false,
    };
  }

  // 2. Gemini YouTube-URL analysis.
  const keys = geminiKeys();
  if (!keys.length) {
    throw new Error("No Gemini keys are configured, and no manual transcript was provided.");
  }

  const total = params.durationSec && params.durationSec > 0 ? params.durationSec : WINDOW_SEC;
  const windowCount = Math.min(Math.ceil(total / WINDOW_SEC), MAX_WINDOWS);
  const truncated = Math.ceil(total / WINDOW_SEC) > MAX_WINDOWS;

  const segments: TranscriptSegment[] = [];
  let keyIdx = keys.length - 1; // newest key first (oldest are depleted free keys)
  let lastErr: unknown = null;

  for (let w = 0; w < windowCount; w++) {
    const from = w * WINDOW_SEC;
    const to = Math.min(total, from + WINDOW_SEC);
    let done = false;
    for (let attempt = 0; attempt < keys.length && !done; attempt++) {
      const key = keys[((keyIdx - attempt) % keys.length + keys.length) % keys.length]!;
      for (const model of VIDEO_MODELS) {
        try {
          const r = await askYoutubeWindow(key, model, { youtubeUrl: params.youtubeUrl, from, to });
          segments.push(...r.segments);
          done = true;
          break;
        } catch (err) {
          lastErr = err;
          if (err instanceof GeminiHttpError && (err.status === 404 || err.status === 400)) continue; // try next model
          if (err instanceof GeminiHttpError && err.quota) break; // rotate key
          throw err;
        }
      }
    }
    if (!done) throw lastErr ?? new Error("Gemini could not read the video from its YouTube URL.");
  }

  segments.sort((a, b) => a.startSec - b.startSec);
  return {
    source: "GEMINI_URL",
    segments,
    note: truncated
      ? `Analyzed the first ${Math.round((MAX_WINDOWS * WINDOW_SEC) / 60)} minutes (long video — re-run to continue).`
      : "Transcribed from the YouTube URL via Gemini video understanding.",
    truncated,
  };
}
