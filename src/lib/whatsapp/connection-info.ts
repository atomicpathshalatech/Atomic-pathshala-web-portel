import "server-only";
import { buildMetaGraphUrl, getWhatsAppEnvConfig } from "./config";
import { getWhatsAppSettings } from "./settings";
import type { WhatsAppAutomationSettingsData } from "./types";

/**
 * Phase 2 — live connection facts for the builder preview + Send confirmation:
 * the sender name the student will actually see, quality rating, and today's
 * messaging limit (best-effort from Meta). Never invents values: if Meta is not
 * reachable/configured the fields are null with an honest `note`.
 *
 * Also reports whether the token / phone-number-id in use comes from the DB or
 * the environment (point 18), so an old saved value can't hide.
 */
export interface ConnectionInfo {
  configured: boolean;
  provider: string;
  senderName: string | null; // Meta verified_name — what the student sees
  displayPhone: string | null;
  qualityRating: string | null; // GREEN | YELLOW | RED
  messagingLimitTier: string | null;
  dailyLimit: number | null; // numeric cap if derivable, else null
  tokenSource: "database" | "env" | null;
  phoneIdSource: "database" | "env" | null;
  note: string | null;
}

const TIER_LIMITS: Record<string, number> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_10K: 10000,
  TIER_100K: 100000,
};

function resolveSources(settings: WhatsAppAutomationSettingsData, env: ReturnType<typeof getWhatsAppEnvConfig>) {
  const dbToken = settings.apiKey && !/^\d+$/.test(settings.apiKey) ? settings.apiKey : null;
  const tokenSource: "database" | "env" | null = dbToken ? "database" : env.accessToken ? "env" : null;
  const phoneIdSource: "database" | "env" | null = settings.phoneNumberId
    ? "database"
    : env.phoneNumberId
      ? "env"
      : null;
  return {
    token: dbToken || env.accessToken,
    phoneNumberId: settings.phoneNumberId || env.phoneNumberId,
    tokenSource,
    phoneIdSource,
  };
}

export async function getConnectionInfo(): Promise<ConnectionInfo> {
  const env = getWhatsAppEnvConfig();
  const settings = await getWhatsAppSettings();
  const { token, phoneNumberId, tokenSource, phoneIdSource } = resolveSources(settings, env);

  const base: ConnectionInfo = {
    configured: false,
    provider: settings.provider,
    senderName: null,
    displayPhone: null,
    qualityRating: null,
    messagingLimitTier: null,
    dailyLimit: null,
    tokenSource,
    phoneIdSource,
    note: null,
  };

  if (settings.provider === "MOCK") {
    return { ...base, note: "Provider is MOCK — preview shows the number, not a Meta-approved sender name." };
  }
  if (!token || !phoneNumberId) {
    return { ...base, note: "Meta is not fully configured (missing token or phone number id)." };
  }

  try {
    const url = buildMetaGraphUrl(
      `${phoneNumberId}?fields=verified_name,display_phone_number,quality_rating,messaging_limit_tier`
    );
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      return { ...base, note: json?.error?.message || `Meta returned HTTP ${res.status}` };
    }
    const tier: string | null = json.messaging_limit_tier || null;
    return {
      ...base,
      configured: true,
      senderName: json.verified_name || null,
      displayPhone: json.display_phone_number || null,
      qualityRating: json.quality_rating || null,
      messagingLimitTier: tier,
      dailyLimit: tier && TIER_LIMITS[tier] != null ? TIER_LIMITS[tier] : null,
      note: null,
    };
  } catch (err: any) {
    return { ...base, note: err?.message || "Could not reach Meta." };
  }
}

export interface CostEstimate {
  count: number;
  category: "MARKETING" | "UTILITY";
  ratePaise: number;
  basePaise: number;
  gstPercent: number;
  gstPaise: number;
  totalPaise: number;
  totalRupees: number;
}

/** Honest cost estimate from the admin-editable rate (never a hard-coded price). */
export function estimateCampaignCost(
  count: number,
  category: "MARKETING" | "UTILITY",
  settings: WhatsAppAutomationSettingsData
): CostEstimate {
  const ratePaise = category === "UTILITY" ? settings.utilityRatePaise : settings.marketingRatePaise;
  const basePaise = Math.max(0, Math.round(count)) * ratePaise;
  const gstPercent = settings.gstPercent ?? 18;
  const gstPaise = Math.round((basePaise * gstPercent) / 100);
  const totalPaise = basePaise + gstPaise;
  return {
    count,
    category,
    ratePaise,
    basePaise,
    gstPercent,
    gstPaise,
    totalPaise,
    totalRupees: totalPaise / 100,
  };
}
