"use client";

import { registerPlugin } from "@capacitor/core";
import { isAndroid, isNativeApp } from "./index";

/**
 * Bridge to the native SMS User Consent OTP reader (Android app only).
 * On the website this is a no-op — manual entry is always available, and
 * the keyboard's own `one-time-code` suggestion still assists there.
 *
 * startListening() resolves once: with a non-empty `code` when the user
 * approved the consent dialog and an OTP was found, or an empty `code` on
 * timeout / denial / cancel. It is a one-shot request per call.
 */
export interface SmsOtpResult {
  code: string;
  message?: string;
  cancelled?: boolean;
  reason?: string;
}

export interface SmsOtpPluginInterface {
  isSupported(): Promise<{ supported: boolean }>;
  startListening(): Promise<SmsOtpResult>;
  stopListening(): Promise<void>;
}

const SmsOtp = registerPlugin<SmsOtpPluginInterface>("SmsOtp");

/** True only inside the Android app, where the native plugin exists. */
export function smsOtpAvailable(): boolean {
  return isNativeApp() && isAndroid();
}

/**
 * Listen for the next OTP SMS and return the detected code (""/null-safe
 * empty when nothing is read). Never throws — any failure means "manual
 * entry only".
 */
export async function listenForOtp(): Promise<string> {
  if (!smsOtpAvailable()) return "";
  try {
    const res = await SmsOtp.startListening();
    return res?.code ?? "";
  } catch (err) {
    console.warn("[SmsOtp] startListening failed:", err);
    return "";
  }
}

/** Stop any in-flight OTP listener (on verify, resend, or leaving the screen). */
export async function stopListeningForOtp(): Promise<void> {
  if (!smsOtpAvailable()) return;
  try {
    await SmsOtp.stopListening();
  } catch (err) {
    console.warn("[SmsOtp] stopListening failed:", err);
  }
}
