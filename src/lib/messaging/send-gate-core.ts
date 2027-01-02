/**
 * Human-send gate — pure core (no imports, no DB).
 *
 * Phase 1 safety rule for Atomic Pathshala outbound messaging:
 *   An outbound WhatsApp message, or a promotional / notification SMS, may
 *   leave the system ONLY if it carries proof that a staff member pressed
 *   "Send" — their user id and the moment they pressed it. Anything that does
 *   not carry that proof is blocked and marked SKIPPED with a reason. If the
 *   gate cannot confirm its settings are readable, it blocks as well
 *   (fail-closed — the opposite of the old "default to ON" behaviour).
 *
 * This file is intentionally dependency-free so it can be unit-tested without
 * a database or path-alias resolution. The DB-backed wrapper lives in
 * ./send-gate.ts.
 *
 * NOTE: this gate deliberately does NOT touch login OTP or any other
 * transactional SMS — those never pass through here.
 */

export interface SendAuthorization {
  /** Id of the staff user who pressed Send. */
  pressedByUserId: string;
  /** When they pressed it (ISO string or Date). */
  pressedAt: string | Date;
}

export type GateReason =
  | "BLOCKED_SETTINGS_UNREADABLE"
  | "BLOCKED_NO_HUMAN_SEND_AUTHORIZATION";

export interface GateResult {
  allowed: boolean;
  reason?: GateReason;
  /** A short human-readable explanation for logs / the SKIPPED row. */
  message?: string;
}

const MESSAGES: Record<GateReason, string> = {
  BLOCKED_SETTINGS_UNREADABLE:
    "Blocked: messaging settings could not be read, so the gate fails closed.",
  BLOCKED_NO_HUMAN_SEND_AUTHORIZATION:
    "Blocked: no staff member pressed Send (automatic sending is disabled).",
};

/**
 * The whole decision, as a pure function. `settingsReadable` is supplied by
 * the caller (the async wrapper performs the real DB read). Settings takes
 * priority: if we cannot even read settings, we never look at authorization.
 */
export function gateDecision(
  auth: SendAuthorization | null | undefined,
  settingsReadable: boolean
): GateResult {
  if (!settingsReadable) {
    return {
      allowed: false,
      reason: "BLOCKED_SETTINGS_UNREADABLE",
      message: MESSAGES.BLOCKED_SETTINGS_UNREADABLE,
    };
  }
  if (!isValidAuthorization(auth)) {
    return {
      allowed: false,
      reason: "BLOCKED_NO_HUMAN_SEND_AUTHORIZATION",
      message: MESSAGES.BLOCKED_NO_HUMAN_SEND_AUTHORIZATION,
    };
  }
  return { allowed: true };
}

/** A well-formed authorization has a non-empty user id and a real timestamp. */
export function isValidAuthorization(
  auth: SendAuthorization | null | undefined
): auth is SendAuthorization {
  if (!auth || typeof auth !== "object") return false;
  if (typeof auth.pressedByUserId !== "string" || auth.pressedByUserId.trim() === "") {
    return false;
  }
  const at = auth.pressedAt;
  if (at instanceof Date) return !isNaN(at.getTime());
  if (typeof at === "string") return at.trim() !== "" && !isNaN(new Date(at).getTime());
  return false;
}

/**
 * Pull a send authorization out of a stored metadata blob (a queue row's
 * `metadata`, a message's `metadata`). Returns null when absent or malformed —
 * which is exactly what pre-existing queued rows and every automatic trigger
 * carry, so they are blocked at dispatch time too.
 */
export function readAuthorization(metadata: unknown): SendAuthorization | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = (metadata as Record<string, unknown>).sendAuthorization as
    | Record<string, unknown>
    | undefined;
  if (!raw) return null;
  const candidate = {
    pressedByUserId: raw.pressedByUserId,
    pressedAt: raw.pressedAt,
  } as SendAuthorization;
  return isValidAuthorization(candidate) ? candidate : null;
}

/** Build a fresh authorization for a staff-initiated send (press = now). */
export function authorizationFor(userId: string, pressedAt: Date = new Date()): SendAuthorization {
  return { pressedByUserId: userId, pressedAt: pressedAt.toISOString() };
}
