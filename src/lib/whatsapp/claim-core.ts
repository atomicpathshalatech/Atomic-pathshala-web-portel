/**
 * Pure model of the queue-claim rule, so the "no double send" guarantee can be
 * unit-tested. In the app this exact rule runs as a single atomic updateMany in
 * engine.ts#processWhatsAppQueue (status + expired-lease guard); here it is a
 * plain function over one row so the decision is provable without a database.
 */
export interface QueueRowState {
  status: "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "SKIPPED" | "CANCELLED";
  scheduledFor: number; // epoch ms
  leaseUntil: number | null; // epoch ms
  attempts: number;
  maxAttempts: number;
}

export const LEASE_MS = 3 * 60 * 1000;

/** Can the worker claim this row right now? */
export function isRowClaimable(row: QueueRowState, now: number): boolean {
  if (row.attempts >= row.maxAttempts) return false;
  if (row.status === "PENDING") return row.scheduledFor <= now;
  // A PROCESSING row is only re-claimable once its lease has expired (crash).
  if (row.status === "PROCESSING") return row.leaseUntil != null && row.leaseUntil < now;
  return false;
}

/**
 * Atomic claim (mirrors the SQL updateMany). Returns true and leases the row on
 * success; a second concurrent attempt on the same row returns false — so a
 * healthy in-flight message is never dispatched twice.
 */
export function tryClaim(row: QueueRowState, now: number): boolean {
  if (!isRowClaimable(row, now)) return false;
  row.status = "PROCESSING";
  row.leaseUntil = now + LEASE_MS;
  row.attempts += 1;
  return true;
}
