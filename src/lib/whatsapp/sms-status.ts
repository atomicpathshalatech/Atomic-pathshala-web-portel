import "server-only";

/**
 * Phase 7 — honest promotional-SMS readiness.
 *
 * Promotional SMS in India needs a DLT-approved sender + flow template. If we do
 * not have one configured, we say "Not set up" with the reason — we never pretend
 * an SMS was sent. (Login OTP uses a separate MSG91 OTP template and is untouched.)
 */
export interface SmsStatus {
  configured: boolean;
  provider: "MSG91_FLOW" | "TWILIO" | null;
  reason: string | null;
}

export function getPromotionalSmsStatus(): SmsStatus {
  const msg91Key = process.env.MSG91_AUTHKEY || process.env.MSG91_WIDGET_AUTHKEY;
  const flowTemplateId = process.env.MSG91_FLOW_TEMPLATE_ID;
  if (msg91Key && flowTemplateId) {
    return { configured: true, provider: "MSG91_FLOW", reason: null };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (sid && token && from) {
    return { configured: true, provider: "TWILIO", reason: null };
  }

  const missing: string[] = [];
  if (!msg91Key) missing.push("MSG91 auth key");
  if (!flowTemplateId) missing.push("a DLT-approved flow template (MSG91_FLOW_TEMPLATE_ID)");
  return {
    configured: false,
    provider: null,
    reason: `Promotional SMS is not set up — missing ${missing.join(" + ")}. India's DLT rules require an approved sender and template before any promotional SMS can go out.`,
  };
}
