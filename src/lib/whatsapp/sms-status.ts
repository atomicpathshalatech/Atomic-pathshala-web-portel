import "server-only";
import { computeSmsStatus, type SmsStatus } from "./sms-core";

export type { SmsStatus };

/**
 * Phase 7 — honest promotional-SMS readiness.
 *
 * Promotional SMS in India needs a DLT-approved sender + flow template. If we do
 * not have one configured, we say "Not set up" with the reason — we never pretend
 * an SMS was sent. (Login OTP uses a separate MSG91 OTP template and is untouched.)
 * The decision logic lives in ./sms-core so it can be unit-tested.
 */
export function getPromotionalSmsStatus(): SmsStatus {
  return computeSmsStatus({
    msg91Key: process.env.MSG91_AUTHKEY || process.env.MSG91_WIDGET_AUTHKEY,
    flowTemplateId: process.env.MSG91_FLOW_TEMPLATE_ID,
    twilioSid: process.env.TWILIO_ACCOUNT_SID,
    twilioToken: process.env.TWILIO_AUTH_TOKEN,
    twilioFrom: process.env.TWILIO_FROM,
  });
}
