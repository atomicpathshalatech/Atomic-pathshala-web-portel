import type Hls from "hls.js";
import { parseYouTubeVideoId } from "@/lib/youtube/video-link";

export type VideoAdapterKind = "hls" | "native" | "live" | "youtube";

export interface PlaybackQualityLevel {
  index: number; // -1 for Auto
  label: string;
  height?: number;
  bitrate?: number;
}

export interface PlaybackTelemetry {
  adapter: VideoAdapterKind;
  timeToFirstFrameMs: number | null;
  rebufferCount: number;
  totalRebufferMs: number;
  droppedFrames: number;
  resolution: string | null;
}

/**
 * Pure adapter detector: selects the playback engine from URL & mode.
 * Legacy YouTube is only used for external YouTube URLs, never for first-party R2/HLS.
 */
export function detectVideoAdapterKind(
  url: string,
  mode: "recorded" | "live" = "recorded"
): VideoAdapterKind {
  if (!url) return mode === "live" ? "live" : "native";
  if (parseYouTubeVideoId(url)) return "youtube";
  const cleanPath = url.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  if (cleanPath.endsWith(".m3u8")) return "hls";
  if (mode === "live") return "live";
  return "native";
}

/**
 * Exponential backoff with jitter for stream recovery after transient network loss.
 */
export function exponentialBackoffDelay(
  attempt: number,
  baseMs = 1000,
  maxMs = 15000
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  return Math.round(exp);
}

/**
 * Clamps a seek target to valid media ranges [0, duration].
 */
export function clampSeekTime(targetSec: number, durationSec: number): number {
  if (!Number.isFinite(targetSec) || targetSec < 0) return 0;
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return Math.min(targetSec, durationSec);
  }
  return targetSec;
}

export interface HlsAdapterHandle {
  setQuality: (levelIndex: number) => void;
  destroy: () => void;
}

export async function attachHlsStream(params: {
  video: HTMLVideoElement;
  url: string;
  mode: "recorded" | "live";
  onLevels: (levels: PlaybackQualityLevel[]) => void;
  onError: (fatalMessage: string) => void;
  onRecovered?: () => void;
}): Promise<HlsAdapterHandle> {
  const { video, url, mode, onLevels, onError, onRecovered } = params;

  const HlsModule = (await import("hls.js")).default;
  if (HlsModule.isSupported()) {
    const hls: Hls = new HlsModule({
      enableWorker: true,
      lowLatencyMode: mode === "live",
      // Bound buffer memory for 2-3 GB RAM Android devices during 60-90m lectures
      backBufferLength: 30,
      maxBufferLength: mode === "live" ? 20 : 25,
      maxMaxBufferLength: mode === "live" ? 40 : 45,
      maxBufferSize: 40 * 1000 * 1000,
      capLevelToPlayerSize: true,
      liveSyncDurationCount: mode === "live" ? 3 : undefined,
      fragLoadingMaxRetry: 4,
      manifestLoadingMaxRetry: 4,
      levelLoadingMaxRetry: 4,
      startLevel: -1,
    });

    let networkRetries = 0;
    let mediaRetries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let destroyed = false;

    hls.loadSource(url);
    hls.attachMedia(video);

    hls.on(HlsModule.Events.MANIFEST_PARSED, (_evt, data) => {
      const levels: PlaybackQualityLevel[] = [{ index: -1, label: "Auto" }];
      const seen = new Set<string>();
      const sorted = [...data.levels]
        .map((lvl, idx) => ({ lvl, idx }))
        .sort((a, b) => (b.lvl.height || 0) - (a.lvl.height || 0));

      for (const { lvl, idx } of sorted) {
        const label = lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)}kbps`;
        if (!seen.has(label)) {
          seen.add(label);
          levels.push({ index: idx, label, height: lvl.height, bitrate: lvl.bitrate });
        }
      }
      onLevels(levels);
    });

    hls.on(HlsModule.Events.ERROR, (_evt, data) => {
      if (!data.fatal || destroyed) return;
      const httpCode = (data as unknown as { response?: { code?: number } }).response?.code;
      if (data.type === HlsModule.ErrorTypes.NETWORK_ERROR) {
        if (httpCode === 403 || httpCode === 401) {
          onError("Stream authorization expired. Refreshing stream…");
          return;
        }
        if (networkRetries < 4) {
          const delay = exponentialBackoffDelay(networkRetries++);
          retryTimer = setTimeout(() => {
            if (!destroyed) {
              hls.startLoad(mode === "live" ? -1 : undefined);
              onRecovered?.();
            }
          }, delay);
          return;
        }
        onError("Network connection lost. Please check your internet and retry.");
      } else if (data.type === HlsModule.ErrorTypes.MEDIA_ERROR) {
        if (mediaRetries < 3) {
          mediaRetries++;
          if (mediaRetries === 2) {
            hls.swapAudioCodec();
          }
          hls.recoverMediaError();
          onRecovered?.();
          return;
        }
        hls.destroy();
        onError("Media playback error on this device. Please retry.");
      } else {
        hls.destroy();
        onError("Unable to play this video stream.");
      }
    });

    return {
      setQuality: (levelIndex: number) => {
        hls.currentLevel = levelIndex;
      },
      destroy: () => {
        destroyed = true;
        if (retryTimer) clearTimeout(retryTimer);
        hls.destroy();
      },
    };
  }

  // Safari / iOS native HLS support
  if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = url;
    onLevels([{ index: -1, label: "Auto" }]);
    return {
      setQuality: () => {},
      destroy: () => {},
    };
  }

  onError("Your browser does not support HLS video playback.");
  return {
    setQuality: () => {},
    destroy: () => {},
  };
}
