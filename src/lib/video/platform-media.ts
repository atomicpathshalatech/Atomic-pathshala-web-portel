/**
 * Browser Picture-in-Picture (Standard + WebKit) and Media Session helpers.
 * All calls use strict feature detection so unsupported browsers fail gracefully.
 */

type WebKitVideoElement = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: "inline" | "fullscreen" | "picture-in-picture") => boolean;
  webkitSetPresentationMode?: (mode: "inline" | "fullscreen" | "picture-in-picture") => void;
  webkitPresentationMode?: "inline" | "fullscreen" | "picture-in-picture";
};

export function isPictureInPictureSupported(video?: HTMLVideoElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (document.pictureInPictureEnabled && (!video || !video.disablePictureInPicture)) {
    return true;
  }
  const wk = video as WebKitVideoElement | null | undefined;
  if (wk && typeof wk.webkitSupportsPresentationMode === "function") {
    try {
      return wk.webkitSupportsPresentationMode("picture-in-picture");
    } catch {
      return false;
    }
  }
  return false;
}

export function isCurrentlyInPictureInPicture(video?: HTMLVideoElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (document.pictureInPictureElement && (!video || document.pictureInPictureElement === video)) {
    return true;
  }
  const wk = video as WebKitVideoElement | null | undefined;
  return wk?.webkitPresentationMode === "picture-in-picture";
}

export async function togglePictureInPicture(video: HTMLVideoElement): Promise<boolean> {
  if (typeof document === "undefined") return false;
  const wk = video as WebKitVideoElement;

  try {
    if (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function") {
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture();
        return false;
      }
      await video.requestPictureInPicture();
      return true;
    }

    if (typeof wk.webkitSetPresentationMode === "function") {
      const next = wk.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
      wk.webkitSetPresentationMode(next);
      return next === "picture-in-picture";
    }
  } catch {
    return false;
  }
  return false;
}

export interface MediaSessionHandlers {
  onPlay?: () => void;
  onPause?: () => void;
  onSeekBackward?: (offset?: number) => void;
  onSeekForward?: (offset?: number) => void;
  onSeekTo?: (time: number) => void;
}

export function syncMediaSession(params: {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string | null;
  playbackState?: "playing" | "paused" | "none";
  duration?: number;
  position?: number;
  playbackRate?: number;
  handlers?: MediaSessionHandlers;
}): () => void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
    return () => {};
  }

  const ms = navigator.mediaSession;
  try {
    if (typeof MediaMetadata !== "undefined") {
      ms.metadata = new MediaMetadata({
        title: params.title || "Atomic Pathshala Lecture",
        artist: params.artist || "Atomic Pathshala",
        album: params.album || "NEET & Board Preparation",
        artwork: params.artworkUrl
          ? [{ src: params.artworkUrl, sizes: "512x512", type: "image/png" }]
          : [{ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }],
      });
    }
    if (params.playbackState) {
      ms.playbackState = params.playbackState;
    }
    if (
      typeof ms.setPositionState === "function" &&
      Number.isFinite(params.duration) &&
      (params.duration ?? 0) > 0 &&
      Number.isFinite(params.position)
    ) {
      ms.setPositionState({
        duration: params.duration!,
        playbackRate: params.playbackRate || 1,
        position: Math.max(0, Math.min(params.position ?? 0, params.duration!)),
      });
    }
  } catch {
    // Some browsers throw on invalid position state
  }

  const actionNames: MediaSessionAction[] = ["play", "pause", "seekbackward", "seekforward", "seekto"];
  const h = params.handlers;
  if (h) {
    try {
      ms.setActionHandler("play", h.onPlay ? () => h.onPlay?.() : null);
      ms.setActionHandler("pause", h.onPause ? () => h.onPause?.() : null);
      ms.setActionHandler(
        "seekbackward",
        h.onSeekBackward ? (d) => h.onSeekBackward?.(d.seekOffset ?? 10) : null
      );
      ms.setActionHandler(
        "seekforward",
        h.onSeekForward ? (d) => h.onSeekForward?.(d.seekOffset ?? 10) : null
      );
      ms.setActionHandler(
        "seekto",
        h.onSeekTo ? (d) => typeof d.seekTime === "number" && h.onSeekTo?.(d.seekTime) : null
      );
    } catch {
      // Action not supported
    }
  }

  return () => {
    for (const action of actionNames) {
      try {
        ms.setActionHandler(action, null);
      } catch {
        // ignore
      }
    }
  };
}
