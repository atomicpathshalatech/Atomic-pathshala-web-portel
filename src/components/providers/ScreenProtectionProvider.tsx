"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { isAndroid, isNativeApp } from "@/lib/platform";
import { setNativeScreenProtection } from "@/lib/platform/screen-protection";
import {
  DEFAULT_SCREEN_PROTECTION_POLICY,
  isPathProtected,
  type ScreenProtectionPolicy,
  type ScreenProtectionSectionKey,
} from "@/lib/security/screen-protection";

type SurfaceListener = () => void;

// Module-level registry of active overlay/modal/player surfaces (e.g., PDF modals,
// floating mini-player, embedded video players) so any mounted protected surface
// can signal protection without requiring prop drilling or extra Context re-renders.
const activeSurfaces = new Map<string, ScreenProtectionSectionKey>();
const surfaceListeners = new Set<SurfaceListener>();

function notifySurfaceListeners() {
  for (const listener of surfaceListeners) {
    listener();
  }
}

/**
 * Registers an active UI surface (such as a PDF viewer modal or video player)
 * with the screen-protection controller while `active` is true.
 */
export function useScreenProtectionSurface(
  surfaceId: string,
  section: ScreenProtectionSectionKey,
  active: boolean = true
) {
  useEffect(() => {
    if (!active) {
      if (activeSurfaces.delete(surfaceId)) {
        notifySurfaceListeners();
      }
      return;
    }

    activeSurfaces.set(surfaceId, section);
    notifySurfaceListeners();

    return () => {
      if (activeSurfaces.delete(surfaceId)) {
        notifySurfaceListeners();
      }
    };
  }, [surfaceId, section, active]);
}

function computeShouldProtect(
  pathname: string | null,
  policy: ScreenProtectionPolicy
): boolean {
  if (isPathProtected(pathname, policy)) {
    return true;
  }
  for (const section of activeSurfaces.values()) {
    if (policy[section]) {
      return true;
    }
  }
  return false;
}

/**
 * Synchronizes Android FLAG_SECURE with the server-authoritative SecurityConfig
 * policy on initial mount, route changes, surface mount/unmount, and foreground
 * transitions.
 */
export function ScreenProtectionProvider() {
  const pathname = usePathname();
  const [policy, setPolicy] = useState<ScreenProtectionPolicy>(DEFAULT_SCREEN_PROTECTION_POLICY);
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const lastAppliedRef = useRef<boolean | null>(null);
  const policyRef = useRef<ScreenProtectionPolicy>(policy);
  policyRef.current = policy;

  const fetchServerPolicy = useCallback(async () => {
    try {
      const res = await fetch("/api/security/screen-protection", {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = await res.json();
      if (body?.success && body?.data?.policy) {
        setPolicy(body.data.policy as ScreenProtectionPolicy);
      }
    } catch {
      // Keep current server-fetched policy on transient network failure.
    }
  }, []);

  // Subscribe to modal/player surface registrations.
  useEffect(() => {
    const listener = () => setSurfaceVersion((v) => v + 1);
    surfaceListeners.add(listener);
    return () => {
      surfaceListeners.delete(listener);
    };
  }, []);

  // Fetch server policy on route navigation so admin updates take effect promptly
  // without relying on an untrusted client-side flag.
  useEffect(() => {
    if (!isNativeApp() || !isAndroid()) return;
    void fetchServerPolicy();
  }, [pathname, fetchServerPolicy]);

  // Re-fetch and re-apply on foreground transition so background/foreground cycles
  // and admin updates while backgrounded are always reflected.
  useEffect(() => {
    if (!isNativeApp() || !isAndroid()) return;

    const onForeground = () => {
      void fetchServerPolicy().then(() => {
        const shouldProtect = computeShouldProtect(pathname, policyRef.current);
        lastAppliedRef.current = shouldProtect;
        void setNativeScreenProtection(shouldProtect);
      });
    };

    window.addEventListener("app:foreground", onForeground);
    return () => {
      window.removeEventListener("app:foreground", onForeground);
    };
  }, [pathname, fetchServerPolicy]);

  // Apply FLAG_SECURE whenever route, policy, or active surfaces change.
  useEffect(() => {
    if (!isNativeApp() || !isAndroid()) return;
    const shouldProtect = computeShouldProtect(pathname, policy);
    if (lastAppliedRef.current === shouldProtect) return;
    lastAppliedRef.current = shouldProtect;
    void setNativeScreenProtection(shouldProtect);
  }, [pathname, policy, surfaceVersion]);

  // Ensure protection is cleared if the provider unmounts.
  useEffect(() => {
    return () => {
      if (isNativeApp() && isAndroid() && lastAppliedRef.current) {
        void setNativeScreenProtection(false);
      }
    };
  }, []);

  return null;
}
