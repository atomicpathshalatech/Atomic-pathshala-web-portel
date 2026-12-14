import "server-only";

export interface WhatsAppEnvConfig {
  provider: "META" | "INTERAKT" | "MOCK";
  phoneNumberId: string | null;
  businessAccountId: string | null;
  accessToken: string | null;
  graphApiVersion: string;
  webhookVerifyToken: string | null;
  appSecret: string | null;
}

export function maskSecret(secret?: string | null): string | null {
  const s = (secret || "").trim();
  if (!s) return null;
  if (s.length <= 8) return "****";
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

/**
 * Resolves WhatsApp Cloud API configuration from server environment variables
 * with backward-compatible aliases (never exposed to NEXT_PUBLIC_*).
 */
export function getWhatsAppEnvConfig(): WhatsAppEnvConfig {
  const accessToken =
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() ||
    process.env.WHATSAPP_API_KEY?.trim() ||
    null;

  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || null;
  const businessAccountId =
    process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() ||
    process.env.WHATSAPP_WABA_ID?.trim() ||
    null;

  const rawVersion = process.env.WHATSAPP_GRAPH_API_VERSION?.trim() || "v20.0";
  const normalizedVersion = rawVersion.startsWith("v") ? rawVersion : `v${rawVersion}`;
  const graphApiVersion = /^v\d+\.\d+$/.test(normalizedVersion) ? normalizedVersion : "v20.0";

  const webhookVerifyToken =
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ||
    process.env.WHATSAPP_VERIFY_TOKEN?.trim() ||
    process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ||
    null;

  const appSecret =
    process.env.WHATSAPP_APP_SECRET?.trim() ||
    process.env.META_APP_SECRET?.trim() ||
    process.env.WHATSAPP_API_SECRET?.trim() ||
    null;

  const rawProv = (process.env.WHATSAPP_PROVIDER || "").trim().toUpperCase();
  const provider: "META" | "INTERAKT" | "MOCK" =
    rawProv === "META" || rawProv === "INTERAKT" || rawProv === "MOCK"
      ? rawProv
      : accessToken && phoneNumberId
        ? "META"
        : "INTERAKT";

  return {
    provider,
    phoneNumberId,
    businessAccountId,
    accessToken,
    graphApiVersion,
    webhookVerifyToken,
    appSecret,
  };
}

export function buildMetaGraphUrl(path: string, version?: string): string {
  const v = version || getWhatsAppEnvConfig().graphApiVersion;
  const cleanPath = path.startsWith("/") ? path.slice(1) : path;
  return `https://graph.facebook.com/${v}/${cleanPath}`;
}

export function validateMandatoryMetaConfig(cfg = getWhatsAppEnvConfig()) {
  const missingMandatory: string[] = [];
  if (!cfg.phoneNumberId) missingMandatory.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!cfg.accessToken) missingMandatory.push("WHATSAPP_ACCESS_TOKEN");

  const missingRecommended: string[] = [];
  if (!cfg.businessAccountId) missingRecommended.push("WHATSAPP_BUSINESS_ACCOUNT_ID");
  if (!cfg.webhookVerifyToken) missingRecommended.push("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  if (!cfg.appSecret) missingRecommended.push("WHATSAPP_APP_SECRET");

  return {
    valid: missingMandatory.length === 0,
    missingMandatory,
    missingRecommended,
  };
}
