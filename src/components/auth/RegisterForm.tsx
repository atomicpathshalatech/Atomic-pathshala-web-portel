"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { useMobileOtp, type OtpVerified } from "@/components/auth/useMobileOtp";
import { OtpDigits } from "@/components/auth/OtpDigits";
import { detectDeviceMeta } from "@/lib/security/device-client";

type Step = "phone" | "code" | "details" | "done";

const CLASS_OPTIONS = ["Class 11", "Class 12", "Dropper"] as const;

/**
 * Student sign-up — direct mobile OTP, no captcha / human-verification step.
 *
 *   Mobile number → Send OTP → Enter OTP → Verify
 *     ├─ number already registered → log in straight away
 *     └─ new number → registration details → Create Account → Dashboard
 *
 * The OTP is generated, texted and verified entirely server-side
 * (/api/auth/otp/send + /verify); this form never handles the code itself.
 */
export function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [step, setStep] = useState<Step>("phone");

  const [verifyToken, setVerifyToken] = useState("");
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [klass, setKlass] = useState<string>("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleVerified({ phone, verifyToken: token, existingAccount }: OtpVerified) {
    if (existingAccount) {
      // Already a member — don't show the sign-up form, just log them in.
      toast.success("You already have an account — logging you in…");
      const deviceMeta = detectDeviceMeta();
      const res = await signIn("otp", {
        identifier: phone,
        verifyToken: token,
        deviceId: deviceMeta.deviceId,
        deviceName: deviceMeta.deviceName,
        deviceCategory: deviceMeta.deviceCategory,
        redirect: false,
      });
      if (res?.ok) {
        router.push("/dashboard");
        router.refresh();
      } else {
        // e.g. device-limit prompt needed — hand off to the full login screen.
        router.push("/login");
      }
      return;
    }
    setVerifiedPhone(phone);
    setVerifyToken(token);
    setStep("details");
  }

  const otp = useMobileOtp({ onVerified: handleVerified, initialPhone: searchParams?.get("phone") ?? "" });

  // The hook owns the phone↔code stage; this form owns details/done. One
  // source of truth avoids the two drifting out of sync.
  const uiStep: Step = step === "details" || step === "done" ? step : otp.phase;

  async function createAccount() {
    setFormError(null);
    if (name.trim().length < 2) return setFormError("Enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setFormError("Enter a valid email.");
    if (!CLASS_OPTIONS.includes(klass as (typeof CLASS_OPTIONS)[number]))
      return setFormError("Select your class.");
    if (password.length < 8) return setFormError("Password must be at least 8 characters.");
    if (password !== confirm) return setFormError("Passwords do not match.");
    setBusy(true);
    try {
      const res = await fetch("/api/students/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: verifiedPhone,
          verifyToken,
          name: name.trim(),
          email: email.trim(),
          class: klass,
          password,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error ?? "Could not create your account.");
      }
      setStep("done");
      const deviceMeta = detectDeviceMeta();
      const r = await signIn("credentials", {
        email: email.trim(),
        password,
        deviceId: deviceMeta.deviceId,
        deviceName: deviceMeta.deviceName,
        deviceCategory: deviceMeta.deviceCategory,
        redirect: false,
      });
      if (r?.ok) {
        router.push("/dashboard");
        router.refresh();
      } else {
        router.push("/login");
      }
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not create your account.");
      setStep("details");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "w-full rounded-xl border border-outline-variant/40 bg-surface px-4 py-3 font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary";

  return (
    <div className="w-full max-w-md glass-card rounded-2xl p-8 md:p-10 space-y-6">
      <div className="space-y-3 text-center flex flex-col items-center">
        <div className="w-14 h-14 rounded-2xl overflow-hidden p-1 bg-white border border-slate-200/80 shadow-sm flex items-center justify-center">
          <img src="/brand/logo.png" alt="Atomic Pathshala Logo" className="w-full h-full object-contain" />
        </div>
        <div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface">
            {uiStep === "phone" && "Create your account"}
            {uiStep === "code" && "Verify your mobile number"}
            {uiStep === "details" && "Complete your registration"}
            {uiStep === "done" && "All set!"}
          </h1>
          <p className="font-body-md text-body-md text-on-surface-variant mt-1">
            {uiStep === "phone" && "Enter your mobile number to get started."}
            {uiStep === "code" && "Enter the OTP sent to your mobile number."}
            {uiStep === "details" && "Fill in your details to create your Atomic Pathshala account."}
            {uiStep === "done" && "Taking you to your dashboard…"}
          </p>
        </div>
      </div>

      {/* STEP 1 — mobile number */}
      {uiStep === "phone" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void otp.sendOtp();
          }}
          className="space-y-5"
          noValidate
        >
          <div className="space-y-1.5">
            <label htmlFor="reg-phone" className="font-label-md text-label-md text-on-surface">
              Mobile number
            </label>
            <div className="flex items-center gap-2">
              <span className="rounded-xl bg-surface-container-low px-3 py-3 font-body-md text-body-md text-on-surface-variant">
                +91
              </span>
              <input
                id="reg-phone"
                type="text"
                inputMode="numeric"
                autoComplete="tel-national"
                value={otp.phone}
                onChange={(e) => otp.setPhone(e.target.value)}
                placeholder="98XXXXXXXX"
                className={inputCls}
              />
            </div>
          </div>
          <p className="text-label-sm font-label-sm text-on-surface-variant">
            You&apos;ll get a one-time code on this number by SMS.
          </p>
          {otp.error && <p className="text-label-sm font-label-sm text-error">{otp.error}</p>}
          <button
            type="submit"
            disabled={otp.sending}
            className="w-full bg-primary text-on-primary font-label-md text-label-md px-8 py-3.5 rounded-xl hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {otp.sending ? "Sending…" : "Send OTP"}
          </button>
        </form>
      )}

      {/* STEP 2 — OTP */}
      {uiStep === "code" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void otp.verify();
          }}
          className="space-y-5"
          noValidate
        >
          <div className="rounded-xl bg-surface-container-low px-4 py-3 text-center text-label-md font-label-md text-on-surface-variant">
            Code sent to <span className="font-bold text-on-surface">+91 {otp.normalised}</span>
            {" · "}
            <button type="button" onClick={() => otp.editPhone()} className="text-primary font-bold hover:underline">
              Change
            </button>
          </div>

          <OtpDigits
            value={otp.code}
            onChange={otp.setCode}
            onComplete={(c) => void otp.verify(c)}
            length={otp.codeLength}
            disabled={otp.verifying}
            invalid={Boolean(otp.error)}
          />

          {otp.debugCode && (
            <p className="text-center text-label-sm font-label-sm text-on-surface-variant">
              Dev code: <span className="font-mono font-bold">{otp.debugCode}</span>
            </p>
          )}
          {otp.error && <p className="text-center text-label-sm font-label-sm text-error">{otp.error}</p>}

          <button
            type="submit"
            disabled={otp.verifying || otp.code.length !== otp.codeLength}
            className="w-full bg-primary text-on-primary font-label-md text-label-md px-8 py-3.5 rounded-xl hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {otp.verifying ? "Verifying…" : "Verify"}
          </button>

          <p className="text-center text-label-sm font-label-sm text-on-surface-variant">
            Didn&apos;t get it?{" "}
            {otp.resendIn > 0 ? (
              <span>Resend in {otp.resendIn}s</span>
            ) : (
              <button type="button" onClick={() => void otp.resend()} className="text-primary font-bold hover:underline">
                Resend OTP
              </button>
            )}
          </p>
        </form>
      )}

      {/* STEP 3 — details */}
      {uiStep === "details" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void createAccount();
          }}
          className="space-y-4"
          noValidate
        >
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-center text-label-md font-label-md text-emerald-700">
            +91 {verifiedPhone} verified ✓
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reg-name" className="font-label-md text-label-md text-on-surface">Full name</label>
            <input id="reg-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your full name" className={inputCls} />
          </div>

          <div className="space-y-1.5">
            <label className="font-label-md text-label-md text-on-surface">Mobile number</label>
            <input value={`+91 ${verifiedPhone}`} readOnly disabled className={`${inputCls} opacity-70 cursor-not-allowed`} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reg-email" className="font-label-md text-label-md text-on-surface">Email address</label>
            <input id="reg-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" className={inputCls} />
          </div>

          <div className="space-y-1.5">
            <label className="font-label-md text-label-md text-on-surface">Class</label>
            <div className="grid grid-cols-3 gap-2">
              {CLASS_OPTIONS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setKlass(c)}
                  className={`rounded-xl border px-2 py-3 text-sm font-bold transition ${
                    klass === c
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-outline-variant/40 text-on-surface-variant hover:border-primary/50"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reg-password" className="font-label-md text-label-md text-on-surface">Password</label>
            <div className="relative">
              <input
                id="reg-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                className={`${inputCls} pr-11`}
              />
              <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary" tabIndex={-1} aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reg-confirm" className="font-label-md text-label-md text-on-surface">Confirm password</label>
            <div className="relative">
              <input
                id="reg-confirm"
                type={showConfirm ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter your password"
                className={`${inputCls} pr-11`}
              />
              <button type="button" onClick={() => setShowConfirm((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary" tabIndex={-1} aria-label={showConfirm ? "Hide password" : "Show password"}>
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {formError && <p className="text-label-sm font-label-sm text-error">{formError}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-primary text-on-primary font-label-md text-label-md px-8 py-3.5 rounded-xl hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {busy ? "Creating…" : "Create Account"}
          </button>
        </form>
      )}

      {uiStep === "done" && (
        <div className="text-center space-y-3">
          <span className="material-symbols-outlined text-4xl text-emerald-500">task_alt</span>
          <p className="font-body-md text-body-md text-on-surface-variant">Account created. Taking you to your dashboard…</p>
        </div>
      )}

      {uiStep !== "done" && (
        <p className="text-center font-label-sm text-label-sm text-on-surface-variant">
          Already have an account?{" "}
          <Link href="/login" className="text-primary font-bold hover:underline">
            Log in
          </Link>
        </p>
      )}
    </div>
  );
}
