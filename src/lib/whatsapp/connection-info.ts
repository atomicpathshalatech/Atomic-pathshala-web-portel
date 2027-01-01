import "server-only";
import { buildMetaGraphUrl, getWhatsAppEnvConfig, maskSecret } from "./config";
import { getWhatsAppSettings } from "./settings";
import { listStoredTemplates } from "./meta-templates";
import { getPromotionalSmsStatus } from "./sms-status";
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

// ---------------------------------------------------------------------------
// Phase 8 — live connection checklist for the Settings tab.
// Each item says whether it is OK, what the value is, and what to do if red.
// Token/secret values are always masked; env-vs-db source is shown (point 18).
// ---------------------------------------------------------------------------

export interface ChecklistItem {
  key: string;
  label: string;
  ok: boolean | null; // null = informational / not applicable
  value: string | null;
  source?: "database" | "env" | null;
  hint: string | null; // what to do when red
}

export interface ConnectionChecklist {
  provider: string;
  configured: boolean;
  items: ChecklistItem[];
  generatedAt: string;
}

export async function getConnectionChecklist(): Promise<ConnectionChecklist> {
  const env = getWhatsAppEnvConfig();
  const settings = await getWhatsAppSettings();
  const info = await getConnectionInfo();
  const sms = getPromotionalSmsStatus();
  const { tokenSource, phoneIdSource } = resolveSources(settings, env);

  const items: ChecklistItem[] = [];

  // 1. Provider / number connected
  items.push({
    key: "provider",
    label: "Provider & number",
    ok: info.configured,
    value: info.configured
      ? `${info.provider}${info.displayPhone ? ` · ${info.displayPhone}` : ""}`
      : info.provider,
    hint: info.configured ? null : info.note || "Connect the WhatsApp number in Meta and set the env vars.",
  });

  // 2. Sender name + approval — what the student actually sees
  items.push({
    key: "senderName",
    label: "Sender name (what students see)",
    ok: info.senderName ? true : info.configured ? false : null,
    value: info.senderName || info.displayPhone || null,
    hint: info.senderName
      ? null
      : "Meta has not approved a display name yet — students will see the phone number. Submit a display name in WhatsApp Manager.",
  });

  // 3. Quality rating
  items.push({
    key: "quality",
    label: "Quality rating",
    ok: info.qualityRating ? info.qualityRating === "GREEN" : null,
    value: info.qualityRating,
    hint:
      info.qualityRating && info.qualityRating !== "GREEN"
        ? "Quality is not GREEN — reduce promotional volume and avoid content users block/report."
        : null,
  });

  // 4. Daily messaging limit
  items.push({
    key: "dailyLimit",
    label: "Today's messaging limit (Meta tier)",
    ok: info.dailyLimit != null ? true : null,
    value: info.messagingLimitTier
      ? `${info.messagingLimitTier}${info.dailyLimit ? ` (~${info.dailyLimit}/day)` : ""}`
      : null,
    hint: null,
  });

  // 5. Templates
  let approved = 0;
  let totalTemplates = 0;
  try {
    const all = await listStoredTemplates();
    totalTemplates = all.length;
    approved = all.filter((t: { status: string }) => t.status === "APPROVED").length;
  } catch {
    /* ignore */
  }
  items.push({
    key: "templates",
    label: "Approved templates",
    ok: approved > 0 ? true : totalTemplates > 0 ? false : null,
    value: totalTemplates > 0 ? `${approved} approved of ${totalTemplates}` : "none synced",
    hint:
      approved === 0
        ? "No approved templates. Sync from Meta, or create and get a template approved before sending."
        : null,
  });

  // 6. Webhook (delivery/read receipts + inbound STOP)
  items.push({
    key: "webhook",
    label: "Webhook configured",
    ok: Boolean(env.webhookVerifyToken && env.appSecret),
    value: env.webhookVerifyToken ? "verify token set" : "missing",
    hint:
      env.webhookVerifyToken && env.appSecret
        ? null
        : "Set WHATSAPP_WEBHOOK_VERIFY_TOKEN and WHATSAPP_APP_SECRET, and point Meta's webhook at /api/whatsapp/webhook, so delivery/read and STOP replies are received.",
  });

  // 7. Access token — masked, with its source
  items.push({
    key: "token",
    label: "Access token",
    ok: tokenSource != null,
    value: tokenSource === "database" ? maskSecret(settings.apiKey) : maskSecret(env.accessToken),
    source: tokenSource,
    hint:
      tokenSource === "database"
        ? "A token saved in the database is overriding the Vercel env var. Clear the DB value to use the env token."
        : tokenSource
          ? null
          : "No access token found in the database or the environment.",
  });

  // 8. Phone number id — with its source
  items.push({
    key: "phoneId",
    label: "Phone number ID",
    ok: phoneIdSource != null,
    value: phoneIdSource === "database" ? maskSecret(settings.phoneNumberId) : maskSecret(env.phoneNumberId),
    source: phoneIdSource,
    hint:
      phoneIdSource === "database"
        ? "A phone number id saved in the database is overriding the env var. Clear the DB value to use the env one."
        : phoneIdSource
          ? null
          : "No phone number id found in the database or the environment.",
  });

  // 9. Promotional SMS (honest — not set up if DLT missing)
  items.push({
    key: "sms",
    label: "Promotional SMS (DLT)",
    ok: sms.configured,
    value: sms.configured ? sms.provider : "Not set up",
    hint: sms.reason,
  });

  return {
    provider: info.provider,
    configured: info.configured,
    items,
    generatedAt: new Date().toISOString(),
  };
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
