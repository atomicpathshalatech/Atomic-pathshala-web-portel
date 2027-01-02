/**
 * Human-send gate — DB-backed wrapper.
 *
 * See ./send-gate-core.ts for the rule. This module performs the real,
 * fail-closed settings read and then delegates to the pure `gateDecision`.
 * Every outbound WhatsApp send (both dispatchers) and every promotional /
 * notification SMS call site routes through `evaluateSend`.
 */
import { prisma } from "@/lib/db";
import {
  gateDecision,
  type GateResult,
  type SendAuthorization,
} from "./send-gate-core";

export {
  gateDecision,
  isValidAuthorization,
  readAuthorization,
  authorizationFor,
} from "./send-gate-core";
export type { SendAuthorization, GateResult, GateReason } from "./send-gate-core";

/**
 * Evaluate the gate for a single send. Reads messaging settings purely to
 * prove the datastore is reachable; if that read throws, the gate blocks
 * (fail-closed). Then applies the human-authorization rule.
 */
export async function evaluateSend(
  auth?: SendAuthorization | null
): Promise<GateResult> {
  let settingsReadable = false;
  try {
    // A real round-trip. The singleton may legitimately be absent (null),
    // which still proves the DB is reachable — only a thrown error blocks.
    await prisma.whatsAppAutomationSetting.findUnique({ where: { id: "singleton" } });
    settingsReadable = true;
  } catch (err) {
    console.error("[SEND_GATE] settings unreadable — failing closed:", err);
    settingsReadable = false;
  }
  return gateDecision(auth, settingsReadable);
}
