import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

type Db = Prisma.TransactionClient | typeof prisma;

/** Thrown when a manual grant would not reconcile (bad amount). Routes map
 *  this to a 400 rather than a 500. */
export class ManualGrantInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManualGrantInvariantError";
  }
}

export interface ManualGrantOrder {
  orderId: string;
  listPrice: number;
  amountPaid: number;
  discountAmount: number;
  /** true when this call created a new MANUAL order, false when the enrollment already had one. */
  mintedOrder: boolean;
}

/**
 * Point 10 — guarantees a manual batch grant has a reconciled money trail.
 *
 * Returns the BatchOrder the enrollment should link to, creating a
 * `gatewayProvider: "MANUAL"` order when none exists, whose
 * `originalAmount === amount + discountAmount`. The list price is read from
 * the trusted server record (never the client), so a manual grant can never
 * silently under/over-state what was collected — finance never sees "access
 * with no order", which is the data-breach vector this closes.
 *
 * Side-effect is limited to minting the order; the caller links `orderId`
 * onto its own enrollment row and writes its own audit entry using the
 * returned split, so each route keeps its existing enrollment / notify flow.
 * Pass a transaction client so the order + enrollment commit atomically.
 */
export async function ensureManualGrantOrder(
  db: Db,
  args: {
    studentId: string;
    batchId: string;
    grantedByUserId: string;
    /** Rupees actually collected (offline cash, partial, etc.). Omit / 0 = full comp. */
    amountPaid?: number | null;
    reason?: string | null;
  }
): Promise<ManualGrantOrder> {
  const { studentId, batchId, grantedByUserId } = args;

  const batch = await db.batch.findUnique({ where: { id: batchId }, select: { price: true } });
  if (!batch) throw new ManualGrantInvariantError("Batch not found.");

  let amountPaid = 0;
  if (args.amountPaid !== undefined && args.amountPaid !== null) {
    const n = Number(args.amountPaid);
    if (!Number.isFinite(n) || n < 0) {
      throw new ManualGrantInvariantError("amountPaid must be a non-negative number.");
    }
    amountPaid = Math.round(n);
  }

  // A batch with no standalone price is a comp: list = amountPaid, zero discount.
  const listPrice = (typeof batch.price === "number" ? Math.round(batch.price) : null) ?? amountPaid;
  if (amountPaid > listPrice) {
    throw new ManualGrantInvariantError(
      "amountPaid cannot exceed the batch list price — a manual grant must reconcile."
    );
  }
  const discountAmount = listPrice - amountPaid;

  // Reuse an order the enrollment already carries (a real paid order, or a
  // prior grant) — never overwrite a genuine payment with a MANUAL order.
  const existing = await db.batchEnrollment.findUnique({
    where: { batchId_studentId: { batchId, studentId } },
    select: { orderId: true },
  });
  if (existing?.orderId) {
    return { orderId: existing.orderId, listPrice, amountPaid, discountAmount, mintedOrder: false };
  }

  const reason = typeof args.reason === "string" ? args.reason.trim().slice(0, 500) : "";
  const order = await db.batchOrder.create({
    data: {
      studentId,
      batchId,
      originalAmount: listPrice,
      discountAmount,
      amount: amountPaid,
      currency: "INR",
      status: "SUCCESS",
      gatewayProvider: "MANUAL",
      notes: { grantType: "MANUAL", grantedById: grantedByUserId, reason },
    },
    select: { id: true },
  });

  return { orderId: order.id, listPrice, amountPaid, discountAmount, mintedOrder: true };
}
