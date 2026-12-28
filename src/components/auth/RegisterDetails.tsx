"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Eye, EyeOff } from "lucide-react";

/**
 * Inline sign-up details, shown on the SAME screen right after a NEW mobile
 * number is OTP-verified in the unified auth flow. The number is already
 * verified and fixed; we collect name / email / password, create the account
 * via the existing /api/students/register route, then sign the student in.
 * No separate "Create an account" page or second OTP is involved.
 */
export function RegisterDetails({
  phone10,
  verifyToken,
  onBack,
}: {
  phone10: string;
  verifyToken: string;
  onBack?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const input =
    "w-full rounded-xl border border-outline-variant/40 bg-surface px-4 py-3 font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary";

  async function createAccount() {
    setError(null);
    if (name.trim().length < 2) return setError("Enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    try {
      const res = await fetch("/api/students/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone10,
          verifyToken,
          name: name.trim(),
          email: email.trim(),
          password,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error ?? "Could not create your account.");
      setDone(true);
      const r = await signIn("credentials", { email: email.trim(), password, redirect: false });
      if (r?.ok) {
        router.push("/dashboard");
        router.refresh();
      } else {
        // Account made but auto-login failed — send them to sign in.
        router.push("/login");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create your account.");
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-3 py-6 text-center">
        <span className="material-symbols-outlined text-4xl text-emerald-500">task_alt</span>
        <p className="font-body-md text-body-md text-on-surface-variant">
          Account created. Taking you to your dashboard…
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-center">
        <h2 className="font-headline-sm text-headline-sm text-on-surface">Complete your registration</h2>
        <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
          Just a few details and you&apos;re in.
        </p>
      </div>

      <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
        <span>+91 {phone10} verified ✓</span>
        {onBack && (
          <button type="button" onClick={onBack} className="font-semibold text-emerald-700/70 hover:text-emerald-800">
            Change
          </button>
        )}
      </div>

      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Full name"
        autoComplete="name"
        className={input}
      />
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email address"
        type="email"
        autoComplete="email"
        className={input}
      />
      <div className="relative">
        <input
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Create a password (min. 8 characters)"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          className={`${input} pr-10`}
        />
        <button
          type="button"
          onClick={() => setShowPassword((p) => !p)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-600 focus:outline-none"
          tabIndex={-1}
          aria-label={showPassword ? "Hide password" : "Show password"}
        >
          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      <div className="relative">
        <input
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="Confirm password"
          type={showConfirm ? "text" : "password"}
          autoComplete="new-password"
          className={`${input} pr-10`}
        />
        <button
          type="button"
          onClick={() => setShowConfirm((p) => !p)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-600 focus:outline-none"
          tabIndex={-1}
          aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
        >
          {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>

      {error && <p className="font-label-sm text-label-sm text-error">{error}</p>}

      <button
        type="button"
        onClick={createAccount}
        disabled={busy}
        className="w-full rounded-xl bg-primary px-8 py-3.5 font-label-md text-label-md text-on-primary transition-all hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Creating…" : "Create account"}
      </button>
    </div>
  );
}
