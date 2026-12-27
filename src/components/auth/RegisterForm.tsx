"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Eye, EyeOff } from "lucide-react";
import { InAppOtp } from "./InAppOtp";

type Step = "phone" | "code" | "details" | "done";

/**
 * Student sign-up. Phone verification is handled by the MSG91 OTP Widget
 * (src/lib/msg91-widget.ts) — it renders its own send/enter/verify popup
 * and returns a signed access token, which /api/auth/otp/verify-widget
 * confirms with MSG91 and exchanges for the short-lived `verifyToken` that
 * /api/students/register expects. No OTP code is handled by this app.
 */
export function RegisterForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalisedPhone = phone.replace(/\D/g, "").replace(/^0+/, "").replace(/^91(?=\d{10}$)/, "");
  const phoneValid = /^[6-9]\d{9}$/.test(normalisedPhone);

  function startVerify() {
    setError(null);
    if (!phoneValid) return setError("Enter a valid 10-digit Indian mobile number.");
    setStep("code");
  }

  // The in-app OTP step hands us a verified MSG91 access token; confirm it
  // server-side (binds it to this number) and exchange it for our register
  // token. The OTP is never re-entered after this.
  async function handleOtpVerified(accessToken: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/otp/verify-widget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalisedPhone, accessToken, purpose: "STUDENT_SIGNUP" }),
      });
      const json = await res.json();
      if (json?.data?.existingAccount) {
        setError("An account already exists for this number. Please sign in instead.");
        setStep("phone");
        return;
      }
      if (!res.ok || !json.success) throw new Error(json.error ?? "Verification failed. Please retry.");
      setVerifyToken(json.data.verifyToken);
      setStep("details");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed. Please retry.");
      setStep("phone");
    } finally {
      setBusy(false);
    }
  }

  async function createAccount() {
    setError(null);
    if (name.trim().length < 2) return setError("Enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter a valid email.");
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    try {
      const res = await fetch("/api/students/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalisedPhone, verifyToken, name: name.trim(), email: email.trim(), password }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Could not create your account.");
      setStep("done");
      const r = await signIn("credentials", { email: email.trim(), password, redirect: false });
      if (r?.ok) router.push("/dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create your account.");
    } finally {
      setBusy(false);
    }
  }

  const card = "w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm";
  const input =
    "w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div className={card}>
      <div className="mb-5 text-center">
        <h1 className="text-xl font-black text-slate-900">Create your student account</h1>
        <p className="mt-1 text-xs text-slate-500">
          {step === "phone" && "Verify your mobile number to begin."}
          {step === "code" && "Enter the code we just sent you."}
          {step === "details" && "Just a few details and you're in."}
          {step === "done" && "All set!"}
        </p>
      </div>

      {step === "phone" && (
        <div className="space-y-3">
          <label className="block">
            <span className="text-xs font-bold text-slate-500">Mobile number</span>
            <div className="mt-1 flex items-center gap-2">
              <span className="rounded-lg bg-slate-100 px-2.5 py-2.5 text-sm font-semibold text-slate-500">+91</span>
              <input
                inputMode="numeric"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit number"
                className={input}
              />
            </div>
          </label>
          <button
            type="button"
            onClick={startVerify}
            disabled={!phoneValid}
            className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Get OTP
          </button>
          <p className="text-center text-[11px] text-slate-400">
            You&apos;ll get a one-time code on this number.
          </p>
        </div>
      )}

      {step === "code" && (
        <InAppOtp
          phone10={normalisedPhone}
          mode="register"
          onVerified={handleOtpVerified}
          onReject={(r) => {
            setError(r.message);
            setStep("phone");
          }}
          onBack={() => setStep("phone")}
        />
      )}

      {step === "details" && (
        <div className="space-y-3">
          <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
            +91 {normalisedPhone} verified ✓
          </div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className={input} />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" type="email" className={input} />
          <div className="relative">
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a password (min. 8 characters)"
              type={showPassword ? "text" : "password"}
              className={`${input} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none transition-colors"
              tabIndex={-1}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div className="relative">
            <input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Confirm password"
              type={showConfirmPassword ? "text" : "password"}
              className={`${input} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword((prev) => !prev)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none transition-colors"
              tabIndex={-1}
              aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
            >
              {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <button
            type="button"
            onClick={createAccount}
            disabled={busy}
            className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? "Creating…" : "Create account"}
          </button>
        </div>
      )}

      {step === "done" && (
        <div className="text-center space-y-3">
          <span className="material-symbols-outlined text-4xl text-emerald-500">task_alt</span>
          <p className="text-sm text-slate-600">Account created. Taking you to your dashboard…</p>
          <Link href="/login" className="text-xs font-semibold text-blue-600">
            Or sign in
          </Link>
        </div>
      )}

      {error && <p className="mt-3 text-xs font-semibold text-red-600">{error}</p>}

      {step !== "done" && (
        <p className="mt-5 text-center text-xs text-slate-500">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-blue-600">
            Sign in
          </Link>
        </p>
      )}
    </div>
  );
}
