"use client";

import { registerPlugin } from "@capacitor/core";
import { isAndroid, isNativeApp } from "./index";

export interface ScreenProtectionPluginInterface {
  setProtected(options: { enabled: boolean }): Promise<{
    enabled: boolean;
    windowSecureFlag: boolean;
  }>;
  getStatus(): Promise<{
    enabled: boolean;
    windowSecureFlag: boolean;
  }>;
}

const ScreenProtection = registerPlugin<ScreenProtectionPluginInterface>("ScreenProtection");

export async function setNativeScreenProtection(enabled: boolean): Promise<boolean> {
  if (!isNativeApp() || !isAndroid()) return false;
  try {
    const res = await ScreenProtection.setProtected({ enabled });
    return Boolean(res?.enabled);
  } catch (err) {
    console.warn("[ScreenProtection] setProtected failed:", err);
    return false;
  }
}

export async function getNativeScreenProtectionStatus(): Promise<{
  enabled: boolean;
  windowSecureFlag: boolean;
} | null> {
  if (!isNativeApp() || !isAndroid()) return null;
  try {
    return await ScreenProtection.getStatus();
  } catch (err) {
    console.warn("[ScreenProtection] getStatus failed:", err);
    return null;
  }
}
