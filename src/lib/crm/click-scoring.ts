/**
 * Pure CRM click-scoring rules — no prisma, no enums import — so they can be
 * unit-tested directly. link-click-crm.ts imports these, so the tests exercise
 * the exact rules the app ships. Priorities are the same strings as the
 * CRMLeadPriority enum ("HOT" | "WARM" | "COLD").
 */
export type Priority = "HOT" | "WARM" | "COLD";

export const PRIORITY_RANK: Record<string, number> = { COLD: 1, WARM: 2, HOT: 3 };

/** A payment / checkout / enrol destination means buying intent → HOT. */
export function isPaymentDestination(url: string): boolean {
  return /checkout|payment|\/pay\b|\bpay\b|buy|enroll|enrol|subscribe|razorpay|cashfree|admission/i.test(
    url
  );
}

/** Only ever raise priority, never lower it. */
export function raisePriority(current: string, target: string): string {
  return (PRIORITY_RANK[target] ?? 0) > (PRIORITY_RANK[current] ?? 0) ? target : current;
}

/** Priority after a click: payment page → HOT, else a COLD lead warms up. */
export function nextPriorityForClick(current: string, payment: boolean): string {
  return raisePriority(current, payment ? "HOT" : current === "COLD" ? "WARM" : current);
}

/** Score added per click (capped by the caller at 100). */
export function clickScoreDelta(payment: boolean): number {
  return payment ? 20 : 10;
}
