/**
 * Pure audience rules — no prisma — so they can be unit-tested. audience.ts uses
 * these, so the tests exercise the exact rules the app ships.
 */

/** Permission = an explicit consent record OR a linked student (registration). */
export function hasPermission(c: { consentSource?: string | null; studentId?: string | null }): boolean {
  return Boolean(c.consentSource) || Boolean(c.studentId);
}

export type RecipientClass = "valid" | "optedOut" | "invalid" | "noPermission";

/**
 * How a single deliverable candidate is counted. Opted-out is ALWAYS excluded;
 * a number with no recorded opt-in stays in the list but cannot receive
 * promotions (Meta requires opt-in). Only "valid" is actually sent.
 */
export function classifyRecipient(v: { status: string; permission: boolean }): RecipientClass {
  if (v.status === "OPTED_OUT") return "optedOut";
  if (v.status === "INVALID") return "invalid";
  if (!v.permission) return "noPermission";
  return "valid";
}
