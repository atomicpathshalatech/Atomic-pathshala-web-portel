import "server-only";
import { StudioErrorCode } from "../types";

export type ElevenLabsFailureCode =
  | "ELEVENLABS_KEY_MISSING"
  | "ELEVENLABS_KEY_INVALID"
  | "ELEVENLABS_AUTH_FAILED"
  | "ELEVENLABS_PERMISSION_DENIED"
  | "ELEVENLABS_QUOTA_EXCEEDED"
  | "ELEVENLABS_CLONING_UNAVAILABLE"
  | "ELEVENLABS_INVALID_AUDIO_SAMPLE"
  | "ELEVENLABS_INVALID_REQUEST"
  | "ELEVENLABS_NETWORK_ERROR";

export interface ElevenLabsFailure {
  code: ElevenLabsFailureCode;
  studioCode: StudioErrorCode;
  httpStatus: number;
  message: string;
  retryable: boolean;
}

export function cleanEnvKey(envRef: string): string | null {
  const raw = process.env[envRef];
  if (!raw) return null;
  let k = raw.trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k.length > 0 ? k : null;
}

function extractElevenLabsDetail(rawBody: string): { statusCode?: string; detail: string } {
  const trimmed = rawBody.trim();
  if (!trimmed) return { detail: "" };
  try {
    const parsed = JSON.parse(trimmed) as {
      detail?: string | { status?: string; message?: string };
      message?: string;
    };
    if (typeof parsed.detail === "string") {
      return { detail: parsed.detail };
    }
    if (parsed.detail && typeof parsed.detail === "object") {
      return {
        statusCode: parsed.detail.status,
        detail: parsed.detail.message || parsed.detail.status || trimmed,
      };
    }
    if (typeof parsed.message === "string") {
      return { detail: parsed.message };
    }
  } catch {
    // Not JSON; fall through to raw text
  }
  return { detail: trimmed.slice(0, 240) };
}

export function classifyElevenLabsHttpError(
  httpStatus: number,
  rawBody: string,
  context: "clone" | "tts" | "sound" = "tts"
): ElevenLabsFailure {
  const { statusCode, detail } = extractElevenLabsDetail(rawBody);
  const haystack = `${statusCode || ""} ${detail}`.toLowerCase();

  if (httpStatus === 401) {
    if (haystack.includes("invalid_api_key") || haystack.includes("invalid api key") || haystack.includes("malformed")) {
      return {
        code: "ELEVENLABS_KEY_INVALID",
        studioCode: "AUTH_ERROR",
        httpStatus: 401,
        message: "ElevenLabs API key is invalid. Please verify ELEVENLABS_API_KEY in your server environment.",
        retryable: false,
      };
    }
    return {
      code: "ELEVENLABS_AUTH_FAILED",
      studioCode: "AUTH_ERROR",
      httpStatus: 401,
      message: detail
        ? `ElevenLabs API authentication failed (401): ${detail.slice(0, 180)}`
        : "ElevenLabs API authentication failed (401). Please verify ELEVENLABS_API_KEY.",
      retryable: false,
    };
  }

  if (httpStatus === 403) {
    if (
      context === "clone" ||
      haystack.includes("instant_voice_cloning") ||
      haystack.includes("voice_cloning") ||
      haystack.includes("can_not_use") ||
      haystack.includes("subscription")
    ) {
      return {
        code: "ELEVENLABS_CLONING_UNAVAILABLE",
        studioCode: "AUTH_ERROR",
        httpStatus: 403,
        message:
          "Voice cloning is unavailable on the current ElevenLabs plan. Upgrade your ElevenLabs subscription or provide an existing ElevenLabs Voice ID.",
        retryable: false,
      };
    }
    return {
      code: "ELEVENLABS_PERMISSION_DENIED",
      studioCode: "AUTH_ERROR",
      httpStatus: 403,
      message: detail
        ? `Insufficient ElevenLabs account permissions (403): ${detail.slice(0, 180)}`
        : "Insufficient ElevenLabs account permissions (403).",
      retryable: false,
    };
  }

  if (
    httpStatus === 402 ||
    haystack.includes("paid_plan_required") ||
    haystack.includes("payment_required")
  ) {
    return {
      code: "ELEVENLABS_PERMISSION_DENIED",
      studioCode: "AUTH_ERROR",
      httpStatus: 403,
      message: detail
        ? `Insufficient ElevenLabs plan permissions (${httpStatus}): ${detail.slice(0, 180)}`
        : "Insufficient ElevenLabs plan permissions. A paid ElevenLabs plan is required for this feature.",
      retryable: false,
    };
  }

  if (
    httpStatus === 429 ||
    haystack.includes("quota_exceeded") ||
    haystack.includes("character_limit") ||
    haystack.includes("limit_exceeded") ||
    haystack.includes("too_many_concurrent")
  ) {
    return {
      code: "ELEVENLABS_QUOTA_EXCEEDED",
      studioCode: httpStatus === 429 ? "RATE_LIMIT" : "QUOTA_EXCEEDED",
      httpStatus: 429,
      message: detail
        ? `ElevenLabs API usage limit exceeded: ${detail.slice(0, 180)}`
        : "ElevenLabs API usage limit exceeded. Please check your character quota or rate limit and try again.",
      retryable: true,
    };
  }

  if (httpStatus === 400 || httpStatus === 422) {
    if (
      context === "clone" &&
      (haystack.includes("audio") ||
        haystack.includes("sample") ||
        haystack.includes("file") ||
        haystack.includes("corrupt") ||
        haystack.includes("duration") ||
        haystack.includes("short") ||
        haystack.includes("format") ||
        haystack.includes("unsupported"))
    ) {
      return {
        code: "ELEVENLABS_INVALID_AUDIO_SAMPLE",
        studioCode: "INVALID_INPUT",
        httpStatus: 400,
        message: detail
          ? `Invalid audio sample: ${detail.slice(0, 180)}`
          : "Invalid audio sample. Please upload or record a clear MP3, WAV, M4A, or WEBM sample.",
        retryable: false,
      };
    }

    if (haystack.includes("voice_limit") || haystack.includes("maximum number of voices")) {
      return {
        code: "ELEVENLABS_QUOTA_EXCEEDED",
        studioCode: "QUOTA_EXCEEDED",
        httpStatus: 400,
        message: detail
          ? `ElevenLabs voice limit reached: ${detail.slice(0, 180)}`
          : "ElevenLabs voice slot limit reached. Delete an unused voice in ElevenLabs or provide an existing Voice ID.",
        retryable: false,
      };
    }

    if (haystack.includes("can_not_use_instant_voice_cloning") || haystack.includes("voice_cloning")) {
      return {
        code: "ELEVENLABS_CLONING_UNAVAILABLE",
        studioCode: "AUTH_ERROR",
        httpStatus: 403,
        message:
          "Voice cloning is unavailable on the current ElevenLabs plan. Upgrade your ElevenLabs subscription or provide an existing ElevenLabs Voice ID.",
        retryable: false,
      };
    }

    return {
      code: "ELEVENLABS_INVALID_REQUEST",
      studioCode: "INVALID_INPUT",
      httpStatus: 400,
      message: detail
        ? `ElevenLabs rejected the request (${httpStatus}): ${detail.slice(0, 180)}`
        : `ElevenLabs rejected the request (${httpStatus}).`,
      retryable: false,
    };
  }

  return {
    code: "ELEVENLABS_NETWORK_ERROR",
    studioCode: "PROVIDER_UNAVAILABLE",
    httpStatus: 502,
    message: detail
      ? `ElevenLabs server error (${httpStatus}): ${detail.slice(0, 180)}`
      : `ElevenLabs server error (${httpStatus}). Please try again.`,
    retryable: true,
  };
}

export function classifyElevenLabsNetworkError(err: unknown): ElevenLabsFailure {
  const msg = err instanceof Error ? err.message : String(err);
  const isTimeout =
    (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) ||
    msg.toLowerCase().includes("timeout");
  return {
    code: "ELEVENLABS_NETWORK_ERROR",
    studioCode: isTimeout ? "TIMEOUT" : "PROVIDER_UNAVAILABLE",
    httpStatus: isTimeout ? 504 : 502,
    message: isTimeout
      ? "Timed out waiting for ElevenLabs API. Please try again."
      : `Network error while contacting ElevenLabs: ${msg.slice(0, 160)}`,
    retryable: true,
  };
}
