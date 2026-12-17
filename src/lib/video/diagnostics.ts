export type PlaybackDiagnosticEventName =
  | "init"
  | "play_start"
  | "buffer_start"
  | "buffer_end"
  | "error"
  | "recovery_attempt"
  | "recovery_success"
  | "url_refresh"
  | "release"
  | "reinit"
  | "network_change";

export interface PlaybackDiagnosticEvent {
  sessionId: string;
  videoId: string;
  mode: "recorded" | "live";
  event: PlaybackDiagnosticEventName;
  positionSec?: number;
  durationSec?: number;
  networkType?: string;
  errorCode?: string | number;
  errorMessage?: string;
  adapter?: string;
  ts: number;
}

const SESSION_KEY = "atomic_playback_diag_sid";

export function getPlaybackSessionId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    let sid = window.sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid =
        "pb_" +
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID().slice(0, 12)
          : Math.random().toString(36).slice(2, 14));
      window.sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return "pb_ephemeral";
  }
}

export function getNetworkTypeLabel(): string {
  if (typeof navigator === "undefined") return "unknown";
  if (!navigator.onLine) return "offline";
  const conn = (navigator as unknown as { connection?: { effectiveType?: string; type?: string } }).connection;
  if (conn?.type && conn?.effectiveType) return `${conn.type}:${conn.effectiveType}`;
  if (conn?.effectiveType) return conn.effectiveType;
  if (conn?.type) return conn.type;
  return "online";
}

/**
 * Strips query parameters and tokens from any message so signed URLs or
 * credentials are never leaked to diagnostics logs.
 */
export function sanitizeDiagnosticMessage(msg: unknown): string | undefined {
  if (typeof msg !== "string" || !msg.trim()) return undefined;
  return msg
    .replace(/https?:\/\/[^\s?]+\?[^\s]*/gi, "[redacted-url]")
    .replace(/(token|signature|x-amz-[a-z-]+|authorization)=[^&\s]+/gi, "$1=[redacted]")
    .slice(0, 240);
}

/**
 * Classifies an HTMLMediaElement / HLS / network error into a clear,
 * student-friendly message and whether automatic recovery should be attempted.
 */
export function classifyPlaybackError(params: {
  mediaErrorCode?: number | null;
  httpStatus?: number | null;
  online?: boolean;
  rawMessage?: string;
}): { userMessage: string; recoverable: boolean; code: string } {
  const online = params.online ?? (typeof navigator !== "undefined" ? navigator.onLine : true);
  if (!online) {
    return {
      userMessage: "No internet connection. Playback will resume automatically when you are back online.",
      recoverable: true,
      code: "OFFLINE",
    };
  }
  if (params.httpStatus === 403 || params.httpStatus === 401) {
    return {
      userMessage: "Refreshing your lecture stream link…",
      recoverable: true,
      code: `HTTP_${params.httpStatus}`,
    };
  }
  if (params.httpStatus === 404 || params.httpStatus === 410) {
    return {
      userMessage: "This video stream is currently unavailable. Please try again later.",
      recoverable: false,
      code: `HTTP_${params.httpStatus}`,
    };
  }
  if (params.httpStatus && params.httpStatus >= 500) {
    return {
      userMessage: "The video server is temporarily busy. Tap Retry to continue.",
      recoverable: true,
      code: `HTTP_${params.httpStatus}`,
    };
  }

  switch (params.mediaErrorCode) {
    case 1: // MEDIA_ERR_ABORTED
      return {
        userMessage: "Playback was interrupted. Tap Retry to resume.",
        recoverable: true,
        code: "MEDIA_ABORTED",
      };
    case 2: // MEDIA_ERR_NETWORK
      return {
        userMessage: "Network interruption detected. Check your connection or tap Retry.",
        recoverable: true,
        code: "MEDIA_NETWORK",
      };
    case 3: // MEDIA_ERR_DECODE
      return {
        userMessage: "Your device had trouble decoding this video segment. Attempting recovery…",
        recoverable: true,
        code: "MEDIA_DECODE",
      };
    case 4: // MEDIA_ERR_SRC_NOT_SUPPORTED
      return {
        userMessage: "Unable to load this video source. Refreshing stream…",
        recoverable: true,
        code: "MEDIA_SRC_NOT_SUPPORTED",
      };
    default:
      return {
        userMessage: params.rawMessage || "Playback interrupted. Tap Retry to continue from where you left off.",
        recoverable: true,
        code: "PLAYBACK_ERROR",
      };
  }
}

export function emitPlaybackDiagnostic(
  input: Omit<PlaybackDiagnosticEvent, "sessionId" | "networkType" | "ts">
): void {
  if (typeof window === "undefined") return;
  try {
    const payload: PlaybackDiagnosticEvent = {
      ...input,
      sessionId: getPlaybackSessionId(),
      networkType: getNetworkTypeLabel(),
      errorMessage: sanitizeDiagnosticMessage(input.errorMessage),
      ts: Date.now(),
    };
    if (process.env.NODE_ENV !== "production") {
      console.debug("[PlaybackDiag]", payload.event, payload);
    }
    // Only ship lifecycle milestones & errors to backend to keep traffic minimal.
    if (
      payload.event === "error" ||
      payload.event === "recovery_attempt" ||
      payload.event === "recovery_success" ||
      payload.event === "reinit"
    ) {
      void fetch("/api/student/playback-diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify(payload),
      }).catch(() => {});
    }
  } catch {
    // diagnostics must never interrupt playback
  }
}
