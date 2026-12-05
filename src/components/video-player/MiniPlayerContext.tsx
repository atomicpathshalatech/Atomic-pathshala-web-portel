"use client";

import React, { createContext, useCallback, useContext, useState } from "react";

export interface MiniPlayerPayload {
  lectureId: string;
  title: string;
  subjectTitle?: string;
  educatorName?: string;
  videoUrl: string;
  posterUrl?: string | null;
  currentTime: number;
  playbackSpeed: number;
  isPlaying: boolean;
  returnPath: string;
  watchContentKey?: string;
}

interface MiniPlayerContextValue {
  active: MiniPlayerPayload | null;
  minimize: (payload: MiniPlayerPayload) => void;
  updateTime: (time: number) => void;
  close: () => void;
  /** Called by full-size player when mounting/restoring to hand off position without duplicate audio. */
  consumeForFullPlayer: (lectureId: string) => number | null;
}

const MiniPlayerContext = createContext<MiniPlayerContextValue | null>(null);

export function MiniPlayerProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<MiniPlayerPayload | null>(null);

  const minimize = useCallback((payload: MiniPlayerPayload) => {
    setActive(payload);
  }, []);

  const updateTime = useCallback((time: number) => {
    setActive((prev) => (prev ? { ...prev, currentTime: time } : null));
  }, []);

  const close = useCallback(() => {
    setActive((prev) => {
      if (prev && prev.currentTime > 0) {
        try {
          localStorage.setItem(`atomic_progress_${prev.lectureId}`, String(prev.currentTime));
        } catch {
          // ignore storage errors
        }
      }
      return null;
    });
  }, []);

  const consumeForFullPlayer = useCallback(
    (lectureId: string): number | null => {
      if (!active || active.lectureId !== lectureId) return null;
      const resumeAt = active.currentTime;
      setActive(null);
      return resumeAt;
    },
    [active]
  );

  return (
    <MiniPlayerContext.Provider value={{ active, minimize, updateTime, close, consumeForFullPlayer }}>
      {children}
    </MiniPlayerContext.Provider>
  );
}

export function useMiniPlayer(): MiniPlayerContextValue | null {
  return useContext(MiniPlayerContext);
}
