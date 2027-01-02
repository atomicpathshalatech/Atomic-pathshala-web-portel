import type { SendAuthorization } from "@/lib/messaging/send-gate-core";

export type WhatsAppProviderType = "MOCK" | "INTERAKT" | "GUPSHUP" | "META" | "AISENSY";

export interface WhatsAppSendParams {
  to: string; // phone number e.g. +919876543210
  recipientName?: string;
  templateName?: string;
  templateLang?: string;
  templateParams?: Record<string, string | number>;
  bodyText: string;
  mediaUrl?: string;
  /** Header media kind when mediaUrl is set on a template (defaults to image). */
  headerFormat?: "IMAGE" | "VIDEO" | "DOCUMENT";
  /**
   * Phase 5 click-tracking: the per-recipient suffix appended to a template's
   * dynamic URL button (the button is defined in Meta as ".../r/{{1}}").
   */
  buttonUrlSuffix?: string;
  /** Index of the URL button to fill (defaults to 0). */
  buttonIndex?: number;
  /** A file sent with the message (template DOCUMENT header, or a plain document message). */
  document?: { url: string; filename: string };
  idempotencyKey: string;
  metadata?: Record<string, any>;
  /**
   * Proof that a staff member pressed Send. Required for anything to actually
   * go out — the human-send gate blocks a send without it. Automatic triggers
   * leave this undefined, so they are blocked and marked SKIPPED.
   */
  sendAuthorization?: SendAuthorization | null;
}

export interface WhatsAppSendResult {
  success: boolean;
  messageId?: string;
  status: "SENT" | "FAILED" | "SKIPPED";
  provider: WhatsAppProviderType;
  error?: string;
  rawResponse?: any;
  /** True when the human-send gate blocked this send (not a delivery failure). */
  skipped?: boolean;
}

export interface WhatsAppAutomationSettingsData {
  digestEnabled: boolean;
  digestSendTime: string; // e.g. "22:00"
  teacherReminderEnabled: boolean;
  teacherReminderMinutes: number; // 15 or 30
  rescheduleAlertEnabled: boolean;
  cancelAlertEnabled: boolean;
  doubtConfirmationEnabled: boolean;
  doubtReminderEnabled: boolean;
  doubtReminderMinutes: number; // 60
  provider: WhatsAppProviderType;
  apiKey?: string | null;
  apiSecret?: string | null;
  phoneNumberId?: string | null;
  // Phase 2: admin-editable billing rate (paise) + GST %, for honest cost estimates.
  marketingRatePaise: number;
  utilityRatePaise: number;
  gstPercent: number;
  // Phase 4: delivery throttles.
  dailyMessageLimit: number;
  perSecondLimit: number;
}

export interface StudentTomorrowClassItem {
  id: string;
  title: string;
  subject?: string | null;
  topic?: string | null;
  teacherName: string;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  youtubeUrl?: string | null;
  batchName: string;
}

export interface StudentTomorrowScheduleDigest {
  studentId: string;
  studentName: string;
  phone: string;
  dateStr: string;
  classes: StudentTomorrowClassItem[];
}
