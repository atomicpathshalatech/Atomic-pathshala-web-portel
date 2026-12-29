"use client";

import { useEffect } from "react";

/**
 * Passive precise-location capture for signed-in students. It only ever acts
 * when BOTH are already true: the student has turned consent on (checked via
 * the API) AND the browser's geolocation permission is already "granted". It
 * never shows a permission prompt itself — the prompt belongs to the explicit
 * toggle in Settings (LocationConsentCard). So this just refreshes the
 * last-known fix on app open for students who have already opted in.
 */
export function StudentLocationCapture() {
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        if (typeof navigator === "undefined" || !navigator.geolocation) return;

        // Only proceed if the permission is already granted — never prompt here.
        if (navigator.permissions?.query) {
          try {
            const status = await navigator.permissions.query({ name: "geolocation" as PermissionName });
            if (status.state !== "granted") return;
          } catch {
            return; // Permissions API unavailable → stay silent.
          }
        } else {
          return;
        }

        // Confirm the student has opted in before capturing anything.
        const res = await fetch("/api/student/location", { cache: "no-store" });
        if (!res.ok) return;
        const j = await res.json();
        if (cancelled || !j?.consent) return;

        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            fetch("/api/student/location", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                source: "APP",
              }),
            }).catch(() => {});
          },
          () => {},
          { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
        );
      } catch {
        /* non-blocking */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
