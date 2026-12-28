"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { OtpDigits } from "./OtpDigits";

const RESEND_SECONDS = 45;

type RejectReason = { code: "noAccount" | "existingAccount"; message: string };

/**
 * In-app OTP entry — no external popup. Sends the code through our server
 * (MSG91 widget API) on mount, shows large code boxes, auto-submits when all
 * six digits are in, supports resend with a cooldown, and hands the verified
 * access token back to the parent. Manual entry always works as a fallback.
 */
export function InAppOtp({
  phone10,
  mode,
  onVerified,
  onReject,
  onBack,
}: {
  phone10: string;
  mode: "login" | "register" | "auth";
  onVerified: (result: { accessToken: string; existingAccount?: boolean }) => void | Promise<void>;
  onReject?: (reason: RejectReason) => void;
  onBack?: () => void;
}) {
  const [reqId, setReqId] = useState("");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const sentOnce = useRef(false);

  const send = useCallback(async () => {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/otp/widget-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone10, mode }),
      });
      const json = await res.json().catch(() => ({}));
      if (json?.data?.noAccount) return onReject?.({ code: "noAccount", message: json.data.message });
      if (json?.data?.existingAccount) return onReject?.({ code: "existingAccount", message: json.data.message });
      if (!res.ok || !json.success || !json.data?.reqId) {
        setError(json?.error ?? "Could not send the code. Please try again.");
        return;
      }
      setReqId(json.data.reqId);
      setCode("");
      setCooldown(RESEND_SECONDS);
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSending(false);
    }
  }, [phone10, mode, onReject]);

  // Send once when this step appears.
  useEffect(() => {
    if (sentOnce.current) return;
    sentOnce.current = true;
    void send();
  }, [send]);

  // Resend cooldown ticker.
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const verify = useCallback(
    async (value: string) => {
      if (!reqId || value.length !== 6 || verifying) return;
      setVerifying(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/otp/widget-verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reqId, otp: value, phone: phone10 }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success || !json.data?.accessToken) {
          setError(json?.error ?? "That code is not correct or has expired. Please try again.");
          setCode("");
          return;
        }
        await onVerified({ accessToken: json.data.accessToken, existingAccount: json.data.existingAccount });
      } catch {
        setError("Network error. Please try again.");
      } finally {
        setVerifying(false);
      }
    },
    [reqId, verifying, onVerified, phone10]
  );

  return (
    <div className="space-y-5">
      <div className="text-center">
        <h2 className="text-lg font-black text-slate-900">Verify your mobile number</h2>
        <p className="mt-1 text-sm text-slate-500">
          Enter the 6-digit code sent to <span className="font-semibold text-slate-700">+91 {phone10}</span>
        </p>
      </div>

      <OtpDigits
        value={code}
        onChange={setCode}
        onComplete={(c) => void verify(c)}
        disabled={sending || verifying}
        invalid={Boolean(error)}
      />

      {error && <p className="text-center text-xs font-semibold text-red-600">{error}</p>}

      <button
        type="button"
        onClick={() => void verify(code)}
        disabled={sending || verifying || code.length !== 6}
        className="w-full rounded-xl bg-blue-600 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
      >
        {verifying ? "Verifying…" : mode === "login" ? "Verify & Log In" : "Verify & Continue"}
      </button>

      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={onBack}
          className="font-semibold text-slate-500 hover:text-slate-700"
        >
          ← Change number
        </button>
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || cooldown > 0}
          className="font-semibold text-blue-600 hover:underline disabled:text-slate-400 disabled:no-underline"
        >
          {sending ? "Sending…" : cooldown > 0 ? `Resend in ${cooldown}s` : "Resend OTP"}
        </button>
      </div>
    </div>
  );
}
