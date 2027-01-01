/**
 * Pure promotional-SMS readiness — no "server-only", so it is unit-testable.
 * sms-status.ts feeds it the real process.env values.
 */
export interface SmsStatus {
  configured: boolean;
  provider: "MSG91_FLOW" | "TWILIO" | null;
  reason: string | null;
}

export interface SmsEnv {
  msg91Key?: string | null;
  flowTemplateId?: string | null;
  twilioSid?: string | null;
  twilioToken?: string | null;
  twilioFrom?: string | null;
}

export function computeSmsStatus(env: SmsEnv): SmsStatus {
  if (env.msg91Key && env.flowTemplateId) {
    return { configured: true, provider: "MSG91_FLOW", reason: null };
  }
  if (env.twilioSid && env.twilioToken && env.twilioFrom) {
    return { configured: true, provider: "TWILIO", reason: null };
  }
  const missing: string[] = [];
  if (!env.msg91Key) missing.push("MSG91 auth key");
  if (!env.flowTemplateId) missing.push("a DLT-approved flow template (MSG91_FLOW_TEMPLATE_ID)");
  return {
    configured: false,
    provider: null,
    reason: `Promotional SMS is not set up — missing ${missing.join(
      " + "
    )}. India's DLT rules require an approved sender and template before any promotional SMS can go out.`,
  };
}
