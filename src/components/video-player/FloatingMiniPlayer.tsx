"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useMiniPlayer } from "./MiniPlayerContext";
import { attachHlsStream, detectVideoAdapterKind, type HlsAdapterHandle } from "@/lib/video/adapters";
import { useWatchHeartbeat } from "@/lib/video/use-watch-heartbeat";
import { syncMediaSession } from "@/lib/video/platform-media";
import { useScreenProtectionSurface } from "@/components/providers/ScreenProtectionProvider";

export function FloatingMiniPlayer() {
  const mini = useMiniPlayer();
  const active = mini?.active ?? null;
  useScreenProtectionSurface("floating-mini-player", "videoPlayback", Boolean(active));
  const router = useRouter();
  const pathname = usePathname();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<HlsAdapterHandle | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useWatchHeartbeat(active?.watchContentKey ?? null, currentTime, duration);

  const adapterKind = active ? detectVideoAdapterKind(active.videoUrl, "recorded") : "native";

  // Automatically close mini-player if user navigated back to the lecture's own route
  useEffect(() => {
    if (!active) return;
    if (pathname === active.returnPath) {
      mini?.close();
    }
  }, [pathname, active, mini]);

  // Attach native or HLS source
  useEffect(() => {
    const v = videoRef.current;
    if (!active || !v || adapterKind === "youtube") return;

    let cancelled = false;
    hlsRef.current?.destroy();
    hlsRef.current = null;

    const applyInitial = () => {
      if (cancelled) return;
      if (active.currentTime > 0 && Number.isFinite(active.currentTime)) {
        v.currentTime = active.currentTime;
      }
      v.playbackRate = active.playbackSpeed || 1;
      if (active.isPlaying) {
        void v.play().catch(() => setIsPlaying(false));
      }
    };

    if (adapterKind === "hls") {
      void attachHlsStream({
        video: v,
        url: active.videoUrl,
        mode: "recorded",
        onLevels: () => {},
        onError: () => {},
      }).then((handle) => {
        if (cancelled) {
          handle.destroy();
          return;
        }
        hlsRef.current = handle;
      });
    } else {
      v.src = active.videoUrl;
    }

    v.addEventListener("loadedmetadata", applyInitial, { once: true });

    return () => {
      cancelled = true;
      v.removeEventListener("loadedmetadata", applyInitial);
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.lectureId, active?.videoUrl, adapterKind]);

  // Sync MediaSession while mini-player is active
  useEffect(() => {
    if (!active || adapterKind === "youtube") return;
    return syncMediaSession({
      title: active.title,
      artist: active.educatorName || "Atomic Pathshala",
      album: active.subjectTitle || "Recorded Lecture",
      artworkUrl: active.posterUrl,
      playbackState: isPlaying ? "playing" : "paused",
      duration,
      position: currentTime,
      playbackRate: active.playbackSpeed,
      handlers: {
        onPlay: () => void videoRef.current?.play().catch(() => {}),
        onPause: () => videoRef.current?.pause(),
        onSeekBackward: (off = 10) => {
          if (videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - off);
        },
        onSeekForward: (off = 10) => {
          if (videoRef.current) {
            const max = videoRef.current.duration || Infinity;
            videoRef.current.currentTime = Math.min(max, videoRef.current.currentTime + off);
          }
        },
      },
    });
  }, [active, adapterKind, isPlaying, duration, currentTime]);

  if (!active || adapterKind === "youtube") return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <aside
      aria-label="Minimized lecture player"
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 lg:bottom-5 lg:right-5 z-40 w-[min(320px,calc(100vw-1.5rem))] rounded-2xl bg-slate-950/95 backdrop-blur-md border border-blue-500/30 shadow-2xl overflow-hidden text-white"
    >
      <div className="flex items-center gap-2.5 p-2">
        <div className="relative w-24 aspect-video rounded-lg overflow-hidden bg-black shrink-0">
          <video
            ref={videoRef}
            playsInline
            preload="metadata"
            poster={active.posterUrl || undefined}
            className="w-full h-full object-cover"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onLoadedMetadata={() => {
              if (videoRef.current) setDuration(videoRef.current.duration || 0);
            }}
            onTimeUpdate={() => {
              if (!videoRef.current) return;
              const t = videoRef.current.currentTime;
              setCurrentTime(t);
              mini?.updateTime(t);
              try {
                localStorage.setItem(`atomic_progress_${active.lectureId}`, String(t));
              } catch {
                // ignore
              }
            }}
          />
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-white truncate">{active.title}</p>
          {active.subjectTitle && (
            <p className="text-[10px] text-blue-300 truncate">{active.subjectTitle}</p>
          )}
          <div className="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                if (v.paused) void v.play().catch(() => {});
                else v.pause();
              }}
              aria-label={isPlaying ? "Pause mini player" : "Play mini player"}
              className="w-7 h-7 rounded-full bg-blue-600 hover:bg-blue-500 flex items-center justify-center transition cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">
                {isPlaying ? "pause" : "play_arrow"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => router.push(active.returnPath)}
              aria-label="Restore full player"
              title="Restore full player"
              className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">open_in_full</span>
            </button>
            <button
              type="button"
              onClick={() => {
                videoRef.current?.pause();
                mini?.close();
              }}
              aria-label="Close mini player"
              title="Close mini player"
              className="w-7 h-7 rounded-full bg-white/10 hover:bg-rose-500/80 flex items-center justify-center transition cursor-pointer ml-auto"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        </div>
      </div>

      {/* Thin progress bar */}
      <div className="h-0.5 w-full bg-white/15">
        <div className="h-full bg-blue-500 transition-[width] duration-200" style={{ width: `${progressPct}%` }} />
      </div>
    </aside>
  );
}
