"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listenForOtp, stopListeningForOtp, smsOtpAvailable } from "@/lib/platform/sms-otp";

/**
 * Drives the direct, captcha-free mobile-OTP flow shared by login and
 * sign-up:
 *
 *   phone  →  POST /api/auth/otp/send   (SMS, server-generated code)
 *   code   →  POST /api/auth/otp/verify (server checks + mints verifyToken)
 *
 * On a correct code it hands the caller the verified phone, a short-lived
 * `verifyToken`, and whether an account already exists — the caller then
 * logs the student in or shows the registration form. No OTP value ever
 * lives in the browser; this hook only moves the code the student typed.
 */

export type OtpVerified = { phone: string; verifyToken: string; existingAccount: boolean };

const RESEND_COOLDOWN = 45; // seconds — matches the server-side cooldown
const CODE_LENGTH = 6;

/** "+91 98…" / "0098…" / spaces → bare 10 digits. */
function normalisePhone(raw: string): string {
  return raw.replace(/\D/g, "").replace(/^0+/, "").replace(/^91(?=\d{10}$)/, "");
}

export function useMobileOtp(opts: {
  onVerified: (v: OtpVerified) => void | Promise<void>;
  initialPhone?: string;
}) {
  const { onVerified } = opts;
  const [phase, setPhase] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState(opts.initialPhone ?? "");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [debugCode, setDebugCode] = useState<string | null>(null);
  // Bumped on every send/resend so the native SMS listener (Android) restarts
  // for the freshly-sent code.
  const [listenNonce, setListenNonce] = useState(0);
  const deadlineRef = useRef<number>(0);

  const normalised = useMemo(() => normalisePhone(phone), [phone]);
  const phoneValid = /^[6-9]\d{9}$/.test(normalised);

  // Resend countdown ticker.
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setResendIn(left);
      if (left <= 0) clearInterval(t);
    }, 500);
    return () => clearInterval(t);
  }, [resendIn]);

  const startCooldown = useCallback((seconds: number) => {
    deadlineRef.current = Date.now() + seconds * 1000;
    setResendIn(seconds);
  }, []);

  const doSend = useCallback(async (): Promise<boolean> => {
    setError(null);
    if (!phoneValid) {
      setError("Enter a valid 10-digit mobile number.");
      return false;
    }
    setSending(true);
    try {
      const res = await fetch("/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalised, purpose: "STUDENT_SIGNUP" }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 429) {
        const retry = Number(json?.details?.retryAfter) || RESEND_COOLDOWN;
        startCooldown(retry);
        setError(json?.error ?? "Please wait a moment before requesting another code.");
        return false;
      }
      if (!res.ok || !json?.success) {
        setError(json?.error ?? "We couldn't send the code right now. Please try again.");
        return false;
      }
      setDebugCode(typeof json.data?.debugCode === "string" ? json.data.debugCode : null);
      startCooldown(RESEND_COOLDOWN);
      setListenNonce((n) => n + 1); // (re)start native SMS auto-read for this code
      return true;
    } catch {
      setError("Network error. Check your connection and try again.");
      return false;
    } finally {
      setSending(false);
    }
  }, [normalised, phoneValid, startCooldown]);

  const sendOtp = useCallback(async () => {
    const ok = await doSend();
    if (ok) {
      setCode("");
      setPhase("code");
    }
  }, [doSend]);

  const resend = useCallback(async () => {
    if (resendIn > 0 || sending) return;
    setCode("");
    await doSend();
  }, [doSend, resendIn, sending]);

  const verify = useCallback(
    async (overrideCode?: string) => {
      const entered = (overrideCode ?? code).replace(/\D/g, "");
      setError(null);
      if (entered.length !== CODE_LENGTH) {
        setError(`Enter the ${CODE_LENGTH}-digit code.`);
        return;
      }
      setVerifying(true);
      try {
        const res = await fetch("/api/auth/otp/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: normalised, purpose: "STUDENT_SIGNUP", code: entered }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          setError(json?.error ?? "That code is not right. Please try again.");
          setCode("");
          return;
        }
        void stopListeningForOtp(); // verified — no need to keep reading SMS
        await onVerified({
          phone: normalised,
          verifyToken: json.data.verifyToken as string,
          existingAccount: Boolean(json.data.existingAccount),
        });
      } catch {
        setError("Network error. Check your connection and try again.");
      } finally {
        setVerifying(false);
      }
    },
    [code, normalised, onVerified]
  );

  const editPhone = useCallback(() => {
    setPhase("phone");
    setCode("");
    setError(null);
  }, []);

  // --- Native SMS auto-read (Android app only) -------------------------------
  // Keep the latest verify in a ref so the listener effect doesn't restart on
  // every keystroke (verify changes as `code` changes).
  const verifyRef = useRef(verify);
  verifyRef.current = verify;

  useEffect(() => {
    if (phase !== "code" || !smsOtpAvailable()) return;
    let cancelled = false;
    // One-shot listen for the just-sent code; resolves with "" on timeout/denial.
    listenForOtp().then((detected) => {
      if (cancelled) return;
      const clean = detected.replace(/\D/g, "").slice(0, CODE_LENGTH);
      if (clean.length === 0) return;
      setCode(clean);
      // Auto-submit only when every digit is filled (requirement #7).
      if (clean.length === CODE_LENGTH) void verifyRef.current(clean);
    });
    return () => {
      cancelled = true;
      void stopListeningForOtp();
    };
  }, [phase, listenNonce]);

  return {
    phase,
    phone,
    setPhone,
    normalised,
    phoneValid,
    code,
    setCode,
    sending,
    verifying,
    error,
    setError,
    resendIn,
    debugCode,
    codeLength: CODE_LENGTH,
    sendOtp,
    resend,
    verify,
    editPhone,
  };
}
