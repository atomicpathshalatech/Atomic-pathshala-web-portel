import "server-only";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { CASHFREE_ORDER_MINUTES, paymentRegistry, refundState } from "@/lib/commerce/payment-provider";
import { cashfree, cashfreeMode, normalizeIndianPhone, CashfreeApiError, type CashfreePayment } from "@/lib/payments/cashfree";
import { failureReason, paymentMethodName } from "@/lib/commerce/payment-messages";
import type { GatewayProvider, WebhookNormalizedEvent } from "@/lib/commerce/types";
import { notifyEnrollment } from "@/lib/email/enrollment";
import type { BatchOrder, BatchOrderStatus, CommercePaymentStatus, Coupon, CouponType, Prisma } from "@prisma/client";

export class CommerceOrderError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "CommerceOrderError";
  }
}

/**
 * Generates sequential, gapless-per-year order numbers: ORD-YYYY-000001
 */
export async function generateOrderNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1));
  const count = await prisma.batchOrder.count({
    where: { createdAt: { gte: yearStart, lt: yearEnd } },
  });
  const suffix = randomBytes(2).toString("hex").toUpperCase();
  return `ORD-${year}-${String(count + 1).padStart(6, "0")}-${suffix}`;
}

/**
 * Generates sequential, gapless-per-year receipt/invoice numbers: INV-YYYY-000001-XXXX
 */
export async function generateInvoiceNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1));
  const count = await prisma.batchOrder.count({
    where: { invoiceNumber: { not: null }, createdAt: { gte: yearStart, lt: yearEnd } },
  });
  const suffix = randomBytes(2).toString("hex").toUpperCase();
  return `INV-${year}-${String(count + 1).padStart(6, "0")}-${suffix}`;
}

/**
 * Pure calculation for coupon discounts:
 * PERCENT: 0-100%, optionally capped by maxDiscountAmount
 * FLAT: rupee discount, capped to order amount
 */
export function calculateCouponDiscount(
  coupon: { type: CouponType; value: number; maxDiscountAmount?: number | null },
  baseAmount: number
): { discountAmount: number; finalPayable: number } {
  if (baseAmount <= 0) return { discountAmount: 0, finalPayable: 0 };

  let rawDiscount = 0;
  if (coupon.type === "PERCENT") {
    rawDiscount = (baseAmount * coupon.value) / 100;
    if (coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0) {
      rawDiscount = Math.min(rawDiscount, coupon.maxDiscountAmount);
    }
  } else {
    rawDiscount = coupon.value;
  }

  // Ensure discount doesn't exceed base amount and final payable is non-negative
  const discountAmount = Math.min(baseAmount, Math.round(rawDiscount * 100) / 100);
  const finalPayable = Math.max(0, Math.round((baseAmount - discountAmount) * 100) / 100);

  return { discountAmount, finalPayable };
}

/**
 * Server-side coupon validator for batch checkouts.
 */
export async function validateBatchCoupon(
  code: string,
  batchId: string,
  baseAmount: number,
  studentId: string
): Promise<{ coupon: Coupon; discountAmount: number; finalPayable: number }> {
  const cleanCode = code.trim().toUpperCase();
  const coupon = await prisma.coupon.findUnique({
    where: { code: cleanCode },
  });

  if (!coupon || !coupon.isActive) {
    throw new CommerceOrderError("Coupon code is invalid or inactive.", "INVALID_COUPON");
  }

  if (coupon.expiresAt && coupon.expiresAt < new Date()) {
    throw new CommerceOrderError("This coupon code has expired.", "EXPIRED_COUPON");
  }

  if (coupon.batchId && coupon.batchId !== batchId) {
    throw new CommerceOrderError("This coupon is not valid for this batch.", "BATCH_MISMATCH");
  }

  if (coupon.minOrderValue != null && baseAmount < coupon.minOrderValue) {
    throw new CommerceOrderError(
      `Minimum order value of ₹${coupon.minOrderValue.toLocaleString("en-IN")} required for this coupon.`,
      "MIN_ORDER_VALUE_NOT_MET"
    );
  }

  if (coupon.maxRedemptions != null && coupon.redeemedCount >= coupon.maxRedemptions) {
    throw new CommerceOrderError("This coupon has reached its maximum redemption limit.", "MAX_REDEMPTIONS_REACHED");
  }

  // Check if student has already used this coupon
  const alreadyUsed = await prisma.couponUsage.findFirst({
    where: { couponId: coupon.id, studentId },
  });
  if (alreadyUsed) {
    throw new CommerceOrderError("You have already used this coupon code.", "ALREADY_REDEEMED");
  }

  const { discountAmount, finalPayable } = calculateCouponDiscount(coupon, baseAmount);

  return { coupon, discountAmount, finalPayable };
}

export type CreateOrderInput = {
  studentId: string;
  batchId: string;
  couponCode?: string;
  gatewayProvider?: GatewayProvider;
  /** Mobile number for the payment page when the profile has none. */
  phone?: string;
};

/** One purchase of one batch by one student at a time (held until the transaction ends). */
async function lockPurchase(tx: Prisma.TransactionClient, studentId: string, batchId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`batch-purchase:${studentId}:${batchId}`}))`;
}

/**
 * Before a new Cashfree checkout: an earlier one for the same batch may still
 * be open. Paid → say so; bank still deciding → wait; same price → continue
 * that one; otherwise close it, so two open checkouts can't both be paid.
 */
async function settleOpenCheckouts(studentId: string, batchId: string, amount: number, couponId: string | null) {
  const open = await prisma.batchOrder.findMany({
    where: {
      studentId,
      batchId,
      gatewayProvider: "CASHFREE",
      gatewayOrderId: { not: null },
      status: { in: ["PENDING", "FAILED"] },
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });
  let reuse: { order: BatchOrder; paymentSessionId: string } | null = null;
  for (const o of open) {
    const state = await syncCashfreeOrder(o.id);
    if (state.status === "SUCCESS") {
      throw new CommerceOrderError("Your payment for this batch is already received. Please refresh the page.", "ALREADY_ENROLLED");
    }
    if (state.paymentPending) {
      throw new CommerceOrderError(
        "Your last payment is still being confirmed by the bank. Please do not pay again; check after a few minutes.",
        "PAYMENT_PENDING"
      );
    }
    if (!state.active) continue;
    const enoughTime = o.expiresAt!.getTime() - Date.now() > 5 * 60_000;
    if (!reuse && enoughTime && o.amount === amount && o.couponId === couponId && state.paymentSessionId) {
      reuse = { order: o, paymentSessionId: state.paymentSessionId };
      continue;
    }
    await cashfree.terminateOrder(o.gatewayOrderId!);
    await prisma.batchOrder.updateMany({
      where: { id: o.id, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "CANCELLED", failureReason: "Replaced by a newer checkout." },
    });
  }
  return reuse;
}

/**
 * Main order creation entrypoint:
 * 1. Resolves batch and pricing server-side from PostgreSQL (tamper-proof).
 * 2. Checks active entitlements (avoids duplicate purchasing).
 * 3. Applies coupon if supplied (validates and calculates discount).
 * 4. Determines whether order is Free (₹0) or Paid.
 * 5. Creates DB BatchOrder & PaymentRecord in PENDING state.
 * 6. Invokes Gateway Adapter to create gateway-level order.
 * 7. Returns client checkout parameters.
 */
export async function createBatchOrder(input: CreateOrderInput) {
  const batch = await prisma.batch.findFirst({
    where: { OR: [{ id: input.batchId }, { code: input.batchId }] },
    select: {
      id: true,
      name: true,
      code: true,
      price: true,
      originalPrice: true,
      isPurchasable: true,
    },
  });

  if (!batch) {
    throw new CommerceOrderError("Batch not found.", "BATCH_NOT_FOUND");
  }

  if (batch.isPurchasable === false || batch.price == null) {
    throw new CommerceOrderError("This batch is not currently available for enrollment/purchase.", "NOT_PURCHASABLE");
  }

  const student = await prisma.student.findUnique({
    where: { id: input.studentId },
    include: { user: { select: { id: true, name: true, email: true, phone: true } } },
  });

  if (!student) {
    throw new CommerceOrderError("Student profile not found.", "STUDENT_NOT_FOUND");
  }

  // Check existing active access
  const { resolveBatchAccess } = await import("@/lib/batch/entitlement");
  const access = await resolveBatchAccess(student.userId, batch.id);
  if (
    access.status === "ACTIVE_ENROLLMENT" ||
    access.status === "ACTIVE_SUBSCRIPTION" ||
    access.status === "ADMIN_GRANTED"
  ) {
    throw new CommerceOrderError("You already have active access to this batch.", "ALREADY_ENROLLED");
  }

  const basePrice = batch.price;
  let finalAmount = basePrice;
  let discountAmount = 0;
  let appliedCouponId: string | null = null;
  let appliedCouponCode: string | null = null;

  if (input.couponCode) {
    const couponRes = await validateBatchCoupon(input.couponCode, batch.id, basePrice, student.id);
    finalAmount = couponRes.finalPayable;
    discountAmount = couponRes.discountAmount;
    appliedCouponId = couponRes.coupon.id;
    appliedCouponCode = couponRes.coupon.code;
  }

  // Provider resolution: If finalAmount is 0, automatic FREE provider
  const selectedProvider: GatewayProvider =
    finalAmount === 0 ? "FREE" : input.gatewayProvider || paymentRegistry.getDefaultProvider();

  const adapter = paymentRegistry.getAdapter(selectedProvider);
  if (!adapter.isConfigured()) {
    throw new CommerceOrderError(
      `Payment gateway [${selectedProvider}] is currently unavailable. Please contact support.`,
      "GATEWAY_UNAVAILABLE"
    );
  }

  const phone = selectedProvider === "CASHFREE" ? normalizeIndianPhone(input.phone) ?? normalizeIndianPhone(student.user.phone) : student.user.phone;
  if (selectedProvider === "CASHFREE") {
    if (!phone) throw new CommerceOrderError("Please enter your 10-digit mobile number to pay.", "PHONE_REQUIRED");
    const reuse = await settleOpenCheckouts(student.id, batch.id, finalAmount, appliedCouponId);
    if (reuse) {
      return {
        orderId: reuse.order.id,
        orderNumber: reuse.order.orderNumber!,
        batchId: batch.id,
        batchName: batch.name,
        originalAmount: basePrice,
        discountAmount,
        amount: finalAmount,
        currency: "INR",
        gatewayProvider: selectedProvider,
        gatewayOrderId: reuse.order.gatewayOrderId!,
        keyId: undefined,
        clientPayload: { paymentSessionId: reuse.paymentSessionId, mode: cashfreeMode() } as Record<string, any> | undefined,
        isFree: false,
      };
    }
  }
  const expiresAt = selectedProvider === "CASHFREE" ? new Date(Date.now() + CASHFREE_ORDER_MINUTES * 60_000) : undefined;

  const orderNumber = await generateOrderNumber();

  // Create internal BatchOrder and PaymentRecord
  const batchOrder = await prisma.batchOrder.create({
    data: {
      orderNumber,
      studentId: student.id,
      batchId: batch.id,
      originalAmount: basePrice,
      discountAmount,
      amount: finalAmount,
      currency: "INR",
      status: "PENDING",
      couponId: appliedCouponId,
      gatewayProvider: selectedProvider,
      expiresAt,
    },
  });

  const paymentRecord = await prisma.paymentRecord.create({
    data: {
      orderId: batchOrder.id,
      amount: finalAmount,
      currency: "INR",
      gatewayProvider: selectedProvider,
      status: "PENDING",
    },
  });

  // Call gateway adapter to initialize gateway order
  const gatewayOrder = await adapter
    .createOrder({
    orderId: batchOrder.id,
    orderNumber,
    amount: finalAmount,
    currency: "INR",
    customer: {
      id: student.id,
      userId: student.userId,
      name: student.user.name,
      email: student.user.email,
      phone,
    },
    notes: {
      batchId: batch.id,
      batchName: batch.name,
      couponCode: appliedCouponCode || "",
    },
    expiresAt,
  })
    .catch(async (err) => {
      // Nothing was charged: keep the attempt in the history with its reason.
      console.error("[commerce] Gateway order could not be created:", err);
      const reason = "The payment page could not be opened. No money was taken.";
      await prisma.batchOrder.update({ where: { id: batchOrder.id }, data: { status: "FAILED", failureReason: reason } });
      await prisma.paymentRecord.update({ where: { id: paymentRecord.id }, data: { status: "FAILED", failureReason: reason } });
      throw new CommerceOrderError("The payment page could not be opened. No money was taken. Please try again in a minute.", "GATEWAY_ERROR");
    });

  // Save gateway references
  await prisma.$transaction([
    prisma.batchOrder.update({
      where: { id: batchOrder.id },
      data: {
        gatewayOrderId: gatewayOrder.gatewayOrderId,
        razorpayOrderId: selectedProvider === "RAZORPAY" ? gatewayOrder.gatewayOrderId : undefined,
      },
    }),
    prisma.paymentRecord.update({
      where: { id: paymentRecord.id },
      data: {
        gatewayOrderId: gatewayOrder.gatewayOrderId,
      },
    }),
  ]);

  return {
    orderId: batchOrder.id,
    orderNumber,
    batchId: batch.id,
    batchName: batch.name,
    originalAmount: basePrice,
    discountAmount,
    amount: finalAmount,
    currency: "INR",
    gatewayProvider: selectedProvider,
    gatewayOrderId: gatewayOrder.gatewayOrderId,
    keyId: gatewayOrder.keyId,
    clientPayload: gatewayOrder.clientPayload,
    isFree: finalAmount === 0,
  };
}

export type VerifyPaymentInput = {
  studentId: string;
  orderId?: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  gatewaySignature?: string;
  provider?: GatewayProvider;
  trustedWebhook?: boolean;
};

/**
 * Verifies payment confirmation and activates student enrollment:
 * 1. Locates order and ensures ownership matches authenticated student.
 * 2. Invokes Payment Gateway Adapter to cryptographically verify signature/status.
 * 3. Race-safe atomic transition using optimistic lock: checks status === PENDING.
 * 4. Assigns invoice number.
 * 5. Bumps coupon redemption count and records CouponUsage.
 * 6. Upserts BatchEnrollment with ACTIVE status and links orderId.
 * 7. Dispatches email enrollment notification and in-app notification.
 */
export async function verifyAndActivateOrder(input: VerifyPaymentInput) {
  // Find order by internal ID or by gateway order ID
  const order = await prisma.batchOrder.findFirst({
    where: {
      OR: [
        ...(input.orderId ? [{ id: input.orderId }] : []),
        { gatewayOrderId: input.gatewayOrderId },
        { razorpayOrderId: input.gatewayOrderId },
      ],
    },
    include: {
      batch: { select: { id: true, name: true, code: true } },
      student: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });

  if (!order) {
    throw new CommerceOrderError("Order not found.", "ORDER_NOT_FOUND");
  }

  if (order.studentId !== input.studentId) {
    throw new CommerceOrderError("Unauthorized: This order belongs to another student.", "FORBIDDEN");
  }

  if (order.status === "SUCCESS") {
    return {
      order,
      alreadyProcessed: true,
      invoiceNumber: order.invoiceNumber,
      orderNumber: order.orderNumber,
    };
  }

  const provider: GatewayProvider =
    (order.gatewayProvider as GatewayProvider) || input.provider || paymentRegistry.getDefaultProvider();
  const adapter = paymentRegistry.getAdapter(provider);

  const verification = input.trustedWebhook
    ? {
        success: true,
        gatewayPaymentId: input.gatewayPaymentId,
        gatewayOrderId: input.gatewayOrderId,
        status: "SUCCESS" as const,
      }
    : await adapter.verifyPayment({
        orderId: order.id,
        gatewayOrderId: input.gatewayOrderId,
        gatewayPaymentId: input.gatewayPaymentId,
        gatewaySignature: input.gatewaySignature,
      });

  if (!verification.success) {
    await prisma.$transaction([
      prisma.batchOrder.update({
        where: { id: order.id },
        data: {
          failureReason: verification.failureReason || "Payment verification failed",
        },
      }),
      prisma.paymentRecord.updateMany({
        where: { orderId: order.id, status: "PENDING" },
        data: {
          status: "FAILED",
          gatewayPaymentId: input.gatewayPaymentId,
          failureReason: verification.failureReason,
        },
      }),
    ]);
    throw new CommerceOrderError(
      verification.failureReason || "Payment verification failed.",
      "VERIFICATION_FAILED"
    );
  }

  return activatePaidOrder(order, { gatewayPaymentId: input.gatewayPaymentId, gatewaySignature: input.gatewaySignature, provider });
}

type OrderForActivation = Prisma.BatchOrderGetPayload<{
  include: {
    batch: { select: { id: true; name: true; code: true } };
    student: { include: { user: { select: { id: true; name: true; email: true } } } };
  };
}>;

/** Money is confirmed received: gives access, the invoice number and the messages. Safe to call any number of times. */
async function activatePaidOrder(
  order: OrderForActivation,
  input: { gatewayPaymentId: string; gatewaySignature?: string; provider: GatewayProvider }
) {
  const { provider } = input;
  const invoiceNumber = await generateInvoiceNumber();

  // Order, payment record and access change together or not at all: a crash in
  // between can never leave a paid student without the batch.
  const claimed = await prisma.$transaction(async (tx) => {
    await lockPurchase(tx, order.studentId, order.batchId);

    const enrolled = await tx.batchEnrollment.findUnique({
      where: { batchId_studentId: { batchId: order.batchId, studentId: order.studentId } },
      select: { status: true },
    });
    const earlier =
      enrolled?.status === "ACTIVE"
        ? await tx.batchOrder.findFirst({
            where: {
              id: { not: order.id },
              studentId: order.studentId,
              batchId: order.batchId,
              amount: { gt: 0 },
              status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] },
            },
            select: { id: true },
          })
        : null;

    // FAILED / CANCELLED too: a second try on the same checkout, or a bank
    // confirming late, succeeds after an earlier failure was recorded.
    const claim = await tx.batchOrder.updateMany({
      where: { id: order.id, status: { in: ["PENDING", "FAILED", "CANCELLED"] } },
      data: {
        status: "SUCCESS",
        failureReason: null,
        invoiceNumber: earlier ? undefined : invoiceNumber,
        ...(earlier ? { notes: { ...asObject(order.notes), duplicateOf: earlier.id } } : {}),
        razorpayPaymentId: provider === "RAZORPAY" ? input.gatewayPaymentId : undefined,
        razorpaySignature: provider === "RAZORPAY" ? input.gatewaySignature : undefined,
      },
    });
    if (claim.count === 0) return null;

    if (provider !== "CASHFREE") {
      await tx.paymentRecord.updateMany({
        where: { orderId: order.id },
        data: {
          status: "SUCCESS",
          gatewayPaymentId: input.gatewayPaymentId,
          gatewaySignature: input.gatewaySignature,
          completedAt: new Date(),
        },
      });
    }
    if (earlier) return { duplicate: true as const, enrollmentId: undefined };

    const enrollment = await tx.batchEnrollment.upsert({
      where: { batchId_studentId: { batchId: order.batchId, studentId: order.studentId } },
      create: { batchId: order.batchId, studentId: order.studentId, status: "ACTIVE", orderId: order.id },
      update: { status: "ACTIVE", droppedAt: null, orderId: order.id },
    });
    return { duplicate: false as const, enrollmentId: enrollment.id };
  });

  if (!claimed) {
    const current = await prisma.batchOrder.findUnique({ where: { id: order.id } });
    return {
      order: current || order,
      alreadyProcessed: true,
      invoiceNumber: current?.invoiceNumber,
      orderNumber: current?.orderNumber,
    };
  }

  if (claimed.duplicate) {
    await refundDuplicateOrder(order.id);
    const current = await prisma.batchOrder.findUnique({ where: { id: order.id } });
    return { order: current || order, alreadyProcessed: false, invoiceNumber: null, orderNumber: order.orderNumber };
  }

  // Record coupon usage if coupon was applied
  if (order.couponId) {
    try {
      await prisma.$transaction(async (tx) => {
        const coupon = await tx.coupon.findUnique({
          where: { id: order.couponId! },
          select: { maxRedemptions: true },
        });
        if (coupon) {
          const updated = await tx.coupon.updateMany({
            where: {
              id: order.couponId!,
              ...(coupon.maxRedemptions != null ? { redeemedCount: { lt: coupon.maxRedemptions } } : {}),
            },
            data: { redeemedCount: { increment: 1 } },
          });
          if (updated.count === 0) {
            console.warn("[commerce] Coupon redemption limit reached during concurrent activation:", order.couponId);
          }
        }
        await tx.couponUsage.create({
          data: {
            couponId: order.couponId!,
            studentId: order.studentId,
            orderId: order.id,
          },
        });
      });
    } catch (couponErr) {
      console.error("[commerce] Error recording coupon usage:", couponErr);
    }
  }

  // Dispatch Welcome & Enrollment Notification Email
  try {
    await notifyEnrollment({
      idempotencyKey: `order_enrollment:${order.id}`,
      kind: "BATCH",
      studentUserId: order.student.userId,
      studentName: order.student.user.name,
      studentEmail: order.student.user.email,
      productName: order.batch.name,
    });
  } catch (emailErr) {
    console.error("[commerce] Failed to dispatch enrollment notification email:", emailErr);
  }

  // Dispatch In-App Notification
  try {
    await prisma.notification.create({
      data: {
        userId: order.student.userId,
        title: "Enrollment Activated! 🎉",
        body: `Your enrollment in ${order.batch.name} is now active. Receipt: ${invoiceNumber}`,
        type: "GENERAL",
        category: "SYSTEM",
        channel: "IN_APP",
        deepLink: `/courses/${order.batch.id}`,
        idempotencyKey: `notif_order_${order.id}`,
      },
    });
  } catch (notifErr) {
    console.error("[commerce] In-app notification creation error:", notifErr);
  }

  // Update CRM Lead Category
  try {
    const { recordActivity, syncCategoryToOutreach } = await import("@/lib/crm/lead-category");
    const category = await recordActivity({ studentId: order.studentId, type: "PAYMENT_SUCCESS" });
    await syncCategoryToOutreach(order.studentId, category);
  } catch (crmErr) {
    console.error("[commerce] CRM activity logging error:", crmErr);
  }

  const updatedOrder = await prisma.batchOrder.findUnique({
    where: { id: order.id },
    include: { batch: true },
  });

  return {
    order: updatedOrder || order,
    alreadyProcessed: false,
    invoiceNumber,
    orderNumber: order.orderNumber,
    enrollmentId: claimed.enrollmentId,
  };
}

/**
 * Reconciles webhook events idempotently:
 * Called by webhook handlers when payment.captured or order.paid arrives.
 */
export async function reconcileOrderFromWebhook(event: WebhookNormalizedEvent) {
  if (!event.gatewayOrderId) return null;

  const order = await prisma.batchOrder.findFirst({
    where: {
      OR: [
        { gatewayOrderId: event.gatewayOrderId },
        { razorpayOrderId: event.gatewayOrderId },
      ],
    },
  });

  if (!order) return null;

  if (event.provider === "CASHFREE") {
    // The message only says "something changed"; the facts come from Cashfree's server.
    if (order.gatewayProvider !== "CASHFREE") return null;
    if (event.eventType === "REFUND_SUCCESS" || event.eventType === "REFUND_FAILED") await syncCashfreeRefunds(order.id);
    else await syncCashfreeOrder(order.id);
    return null;
  }

  if (event.eventType === "PAYMENT_SUCCESS") {
    return verifyAndActivateOrder({
      studentId: order.studentId,
      orderId: order.id,
      gatewayOrderId: event.gatewayOrderId,
      gatewayPaymentId: event.gatewayPaymentId || `WH_PAY_${Date.now()}`,
      provider: event.provider,
      trustedWebhook: true,
    });
  }

  if (event.eventType === "PAYMENT_FAILED") {
    await prisma.batchOrder.updateMany({
      where: { id: order.id, status: "PENDING" },
      data: {
        status: "FAILED",
        failureReason: "Payment failed according to gateway webhook event",
      },
    });
  }

  return null;
}

export type RecordRefundInput = {
  orderId: string;
  amount: number;
  reason?: string;
  processedById: string;
  revokeAccess?: boolean;
};

/**
 * Processes refund on a Batch Order:
 * 1. Checks that order was successful.
 * 2. Checks refundable balance (amount - prior successful refunds).
 * 3. Dispatches refund via Gateway Adapter if paid online, or manual offline record.
 * 4. Records BatchRefund.
 * 5. Updates BatchOrder status to REFUNDED or PARTIALLY_REFUNDED.
 * 6. If access revocation requested, drops BatchEnrollment.
 */
export async function recordBatchOrderRefund(input: RecordRefundInput) {
  const { order, latestPayment, refund, isFullRefund } = await prisma.$transaction(async (tx) => {
    const head = await tx.batchOrder.findUnique({ where: { id: input.orderId }, select: { studentId: true, batchId: true } });
    if (!head) throw new CommerceOrderError("Order not found.", "ORDER_NOT_FOUND");
    await lockPurchase(tx, head.studentId, head.batchId);
    const order = await tx.batchOrder.findUniqueOrThrow({
      where: { id: input.orderId },
      include: {
        refunds: true,
        paymentRecords: { where: { status: "SUCCESS" } },
        batch: true,
        student: { include: { user: true } },
      },
    });
    if (order.status !== "SUCCESS" && order.status !== "PARTIALLY_REFUNDED") {
      throw new CommerceOrderError("Only successfully paid orders can be refunded.", "INVALID_ORDER_STATUS");
    }
    // Refunds still on their way count too, so the same money is never sent back twice.
    const already = order.refunds.filter((r) => r.status !== "FAILED").reduce((sum, r) => sum + r.amount, 0);
    const refundable = Math.round((order.amount - already) * 100) / 100;
    if (input.amount <= 0 || input.amount > refundable) {
      throw new CommerceOrderError(
        `Refund amount of ₹${input.amount} exceeds refundable balance of ₹${refundable}.`,
        "INVALID_REFUND_AMOUNT"
      );
    }
    const refund = await tx.batchRefund.create({
      data: {
        orderId: order.id,
        paymentRecordId: order.paymentRecords[0]?.id,
        amount: input.amount,
        reason: input.reason || null,
        status: "PENDING",
        processedById: input.processedById,
      },
    });
    return { order, latestPayment: order.paymentRecords[0], refund, isFullRefund: input.amount >= refundable };
  });

  const provider = (order.gatewayProvider as GatewayProvider) || "OFFLINE";
  let gatewayRefundId: string | undefined;
  let refundStatus: "SUCCESS" | "PENDING" = "SUCCESS";
  if (provider !== "OFFLINE" && provider !== "FREE" && latestPayment?.gatewayPaymentId) {
    try {
      const result = await paymentRegistry.getAdapter(provider).initiateRefund({
        paymentRecordId: latestPayment.id,
        gatewayPaymentId: latestPayment.gatewayPaymentId,
        gatewayOrderId: order.gatewayOrderId ?? undefined,
        refundId: refund.id,
        amount: input.amount,
        currency: order.currency,
        reason: input.reason,
      });
      if (result.status === "FAILED") throw new CommerceOrderError(result.failureReason || "The refund was refused.", "REFUND_FAILED");
      gatewayRefundId = result.gatewayRefundId;
      if (provider === "CASHFREE") refundStatus = result.status;
    } catch (err) {
      // A clear "no" is final. With a timeout the refund may exist at Cashfree:
      // the row stays PENDING and the reconcile job asks for it by its id.
      const unknown = provider === "CASHFREE" && !(err instanceof CommerceOrderError) && !(err instanceof CashfreeApiError && err.httpStatus < 500);
      if (!unknown) {
        await prisma.batchRefund.update({ where: { id: refund.id }, data: { status: "FAILED" } });
        throw err instanceof CommerceOrderError ? err : new CommerceOrderError((err as Error).message, "REFUND_FAILED");
      }
      refundStatus = "PENDING";
    }
  }

  await prisma.$transaction([
    prisma.batchRefund.update({ where: { id: refund.id }, data: { status: refundStatus, gatewayRefundId } }),
    prisma.batchOrder.update({
      where: { id: order.id },
      data: { status: (isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED") satisfies BatchOrderStatus },
    }),
    ...(input.revokeAccess && isFullRefund
      ? [
          // Only the access this very payment gave.
          prisma.batchEnrollment.updateMany({
            where: { batchId: order.batchId, studentId: order.studentId, OR: [{ orderId: order.id }, { orderId: null }] },
            data: { status: "DROPPED", droppedAt: new Date() },
          }),
        ]
      : []),
  ]);

  // Dispatch In-App Notification
  try {
    await prisma.notification.create({
      data: {
        userId: order.student.userId,
        title: refundStatus === "SUCCESS" ? "Refund Processed" : "Refund Started",
        body: `A refund of ₹${input.amount.toLocaleString("en-IN")} has been ${refundStatus === "SUCCESS" ? "processed" : "started"} for order ${order.orderNumber || order.id}. See Billing History for its status.`,
        deepLink: "/subscription/billing",
        type: "GENERAL",
        category: "SYSTEM",
        channel: "IN_APP",
      },
    });
  } catch (err) {
    console.error("[commerce] Refund notification error:", err);
  }

  return { ...refund, status: refundStatus, gatewayRefundId: gatewayRefundId ?? null };
}

// ----------------------------------------------------------------------------
// CASHFREE: one function asks Cashfree for the truth; the checkout screen, the
// webhook and the reconcile job all use it, in any order and any number of times.
// ----------------------------------------------------------------------------

function asObject(v: unknown): Record<string, any> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {};
}

const ATTEMPT_STATUS: Record<string, CommercePaymentStatus> = {
  SUCCESS: "SUCCESS",
  PENDING: "PROCESSING",
  CANCELLED: "CANCELLED",
  USER_DROPPED: "CANCELLED",
};

/** Every try the student made (wrong PIN, low balance, …) becomes one row of the history. */
async function recordAttempts(order: BatchOrder, payments: CashfreePayment[]) {
  const attempts = payments.filter((p) => p.payment_status !== "NOT_ATTEMPTED");
  if (!attempts.length) return;
  await prisma.$transaction(async (tx) => {
    await lockPurchase(tx, order.studentId, order.batchId);
    const rows = await tx.paymentRecord.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    let blank = rows.find((r) => !r.gatewayPaymentId);
    for (const p of [...attempts].sort((a, b) => Date.parse(a.payment_time ?? "") - Date.parse(b.payment_time ?? ""))) {
      const gatewayPaymentId = String(p.cf_payment_id);
      const status = ATTEMPT_STATUS[p.payment_status] ?? "FAILED";
      const when = (t?: string | null) => (t && !Number.isNaN(Date.parse(t)) ? new Date(t) : undefined);
      const data = {
        amount: order.amount,
        gatewayProvider: "CASHFREE",
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId,
        status,
        method: paymentMethodName(p),
        failureReason: status === "FAILED" || status === "CANCELLED" ? failureReason(p) : null,
        initiatedAt: when(p.payment_time),
        completedAt: status === "PROCESSING" ? null : when(p.payment_completion_time) ?? new Date(),
        metadata: { bankReference: p.bank_reference ?? null, error: p.error_details ?? null } as Prisma.InputJsonValue,
      };
      const existing = rows.find((r) => r.gatewayPaymentId === gatewayPaymentId) ?? blank;
      if (existing) {
        if (existing === blank) blank = undefined;
        await tx.paymentRecord.update({ where: { id: existing.id }, data });
      } else {
        await tx.paymentRecord.create({ data: { ...data, orderId: order.id } });
      }
    }
  });
}

export type CashfreeOrderState = {
  status: BatchOrderStatus;
  /** The bank is still deciding on a payment already made. */
  paymentPending: boolean;
  /** The checkout can still be paid. */
  active: boolean;
  paymentSessionId?: string;
  failureReason: string | null;
};

export async function syncCashfreeOrder(orderId: string): Promise<CashfreeOrderState> {
  const order = await prisma.batchOrder.findUnique({
    where: { id: orderId },
    include: {
      batch: { select: { id: true, name: true, code: true } },
      student: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });
  if (!order || order.gatewayProvider !== "CASHFREE" || !order.gatewayOrderId) {
    throw new CommerceOrderError("Order not found.", "ORDER_NOT_FOUND");
  }
  const done = (status: BatchOrderStatus): CashfreeOrderState => ({ status, paymentPending: false, active: false, failureReason: null });
  if (order.status === "SUCCESS" || order.status === "REFUNDED" || order.status === "PARTIALLY_REFUNDED") return done(order.status);

  const [cf, payments] = await Promise.all([cashfree.getOrder(order.gatewayOrderId), cashfree.getPayments(order.gatewayOrderId)]);
  await recordAttempts(order, payments);

  const paid = payments.find((p) => p.payment_status === "SUCCESS");
  if (cf.order_status === "PAID" && paid) {
    // Access only for exactly the price we asked for.
    if (Math.round(cf.order_amount * 100) !== Math.round(order.amount * 100) || cf.order_currency !== order.currency) {
      console.error(`[commerce] Amount mismatch on order ${order.id}: expected ${order.amount}, Cashfree has ${cf.order_amount}`);
      const reason = "The amount paid does not match the course price. Our team is checking it.";
      await prisma.batchOrder.update({ where: { id: order.id }, data: { failureReason: reason } });
      return { status: order.status, paymentPending: true, active: false, failureReason: reason };
    }
    const result = await activatePaidOrder(order, { gatewayPaymentId: String(paid.cf_payment_id), provider: "CASHFREE" });
    return done(result.order.status);
  }

  const active = cf.order_status === "ACTIVE";
  const paymentPending = cf.order_status === "PAID" || payments.some((p) => p.payment_status === "PENDING");
  const lastFailed = [...payments]
    .filter((p) => p.payment_status !== "NOT_ATTEMPTED")
    .sort((a, b) => Date.parse(b.payment_time ?? "") - Date.parse(a.payment_time ?? ""))[0];
  const reason = paymentPending ? null : lastFailed ? failureReason(lastFailed) : active ? null : "The payment was not completed.";
  const status: BatchOrderStatus = paymentPending || (!lastFailed && active) ? "PENDING" : lastFailed ? "FAILED" : "CANCELLED";
  await prisma.batchOrder.updateMany({
    where: { id: order.id, status: { in: ["PENDING", "FAILED", "CANCELLED"] } },
    data: { status, failureReason: reason },
  });

  if (status === "FAILED" && lastFailed) {
    await prisma.notification
      .create({
        data: {
          userId: order.student.userId,
          title: "Payment not completed",
          body: `${order.batch.name}: ${reason} If money was deducted, your bank returns it on its own, usually within 5 working days.`,
          type: "GENERAL",
          category: "SYSTEM",
          channel: "IN_APP",
          deepLink: "/subscription/billing",
          idempotencyKey: `notif_payfail_${lastFailed.cf_payment_id}`,
        },
      })
      .catch((err: any) => {
        if (err?.code !== "P2002") console.error("[commerce] Failed-payment notification error:", err);
      });
  }
  return { status, paymentPending, active, paymentSessionId: active ? cf.payment_session_id : undefined, failureReason: reason };
}

/** The batch was already paid for: the second payment goes back in full, on its own. */
async function refundDuplicateOrder(orderId: string) {
  try {
    await recordBatchOrderRefund({
      orderId,
      amount: (await prisma.batchOrder.findUniqueOrThrow({ where: { id: orderId } })).amount,
      reason: "Paid twice for the same batch",
      processedById: "SYSTEM",
      revokeAccess: false,
    });
  } catch (err) {
    // The reconcile job tries again.
    console.error(`[commerce] Automatic refund of duplicate order ${orderId} failed:`, err);
  }
}

/** Asks Cashfree how the order's unfinished refunds are doing. */
export async function syncCashfreeRefunds(orderId: string) {
  const order = await prisma.batchOrder.findUnique({
    where: { id: orderId },
    include: { refunds: { where: { status: "PENDING" } } },
  });
  if (!order?.gatewayOrderId || order.gatewayProvider !== "CASHFREE") return;
  for (const r of order.refunds) {
    let state: "SUCCESS" | "PENDING" | "FAILED";
    let arn: string | null = null;
    let cfRefundId: string | undefined;
    let processedAt: string | null = null;
    try {
      const cf = await cashfree.getRefund(order.gatewayOrderId, r.id);
      state = refundState(cf.refund_status);
      arn = cf.refund_arn ?? null;
      cfRefundId = String(cf.cf_refund_id);
      processedAt = cf.processed_at ?? null;
    } catch (err) {
      // Never reached Cashfree (checked only after any request in flight has ended).
      if (!(err instanceof CashfreeApiError && err.httpStatus === 404) || Date.now() - r.createdAt.getTime() < 10 * 60_000) throw err;
      state = "FAILED";
    }
    if (state === "PENDING") {
      if (cfRefundId && !r.gatewayRefundId) await prisma.batchRefund.update({ where: { id: r.id }, data: { gatewayRefundId: cfRefundId } });
      continue;
    }
    await prisma.$transaction(async (tx) => {
      await lockPurchase(tx, order.studentId, order.batchId);
      const claim = await tx.batchRefund.updateMany({ where: { id: r.id, status: "PENDING" }, data: { status: state, gatewayRefundId: cfRefundId } });
      if (claim.count === 0) return;
      const fresh = await tx.batchOrder.findUniqueOrThrow({ where: { id: order.id }, include: { refunds: true } });
      const notes = asObject(fresh.notes);
      if (state === "SUCCESS") {
        await tx.batchOrder.update({
          where: { id: order.id },
          data: { notes: { ...notes, refunds: { ...asObject(notes.refunds), [r.id]: { arn, processedAt } } } },
        });
        return;
      }
      // Refund refused: the money is still with us, so the order counts as paid
      // again and the access it gave comes back.
      const back = fresh.refunds.some((x) => x.status !== "FAILED") ? "PARTIALLY_REFUNDED" : "SUCCESS";
      await tx.batchOrder.update({ where: { id: order.id }, data: { status: back } });
      await tx.batchEnrollment.updateMany({ where: { orderId: order.id, status: "DROPPED" }, data: { status: "ACTIVE", droppedAt: null } });
      await tx.auditLog.create({
        data: { action: "BATCH_REFUND_FAILED", entityType: "BatchOrder", entityId: order.id, metadata: { refundId: r.id, amount: r.amount } },
      });
    });
  }
}

/**
 * Safety net for lost webhooks and closed tabs: re-checks recent unfinished
 * Cashfree orders and refunds. Run by /api/cron/payments/reconcile.
 */
export async function reconcileCashfree(limit = 25) {
  const DAY = 86_400_000;
  const [orders, refunds, duplicates] = await Promise.all([
    prisma.batchOrder.findMany({
      where: {
        gatewayProvider: "CASHFREE",
        gatewayOrderId: { not: null },
        status: { in: ["PENDING", "FAILED"] },
        expiresAt: { gt: new Date(Date.now() - 2 * DAY) },
        createdAt: { lt: new Date(Date.now() - 2 * 60_000) },
      },
      orderBy: { updatedAt: "asc" },
      take: limit,
      select: { id: true },
    }),
    prisma.batchRefund.findMany({
      where: { status: "PENDING", order: { gatewayProvider: "CASHFREE" }, createdAt: { gt: new Date(Date.now() - 45 * DAY) } },
      orderBy: { updatedAt: "asc" },
      take: limit,
      select: { orderId: true },
    }),
    prisma.batchOrder.findMany({
      where: { gatewayProvider: "CASHFREE", status: "SUCCESS", notes: { path: ["duplicateOf"], not: "" }, createdAt: { gt: new Date(Date.now() - 45 * DAY) } },
      take: limit,
      select: { id: true, notes: true },
    }),
  ]);
  const errors: string[] = [];
  const each = async (ids: string[], fn: (id: string) => Promise<unknown>) => {
    for (const id of new Set(ids)) {
      try {
        await fn(id);
      } catch (err) {
        errors.push(`${id}: ${(err as Error).message}`);
      }
    }
  };
  await each(orders.map((o) => o.id), syncCashfreeOrder);
  await each(refunds.map((r) => r.orderId), syncCashfreeRefunds);
  await each(duplicates.filter((d) => asObject(d.notes).duplicateOf).map((d) => d.id), refundDuplicateOrder);
  return { orders: orders.length, refunds: refunds.length, duplicates: duplicates.length, errors };
}

/**
 * Direct self-enrollment for completely FREE batches (price === 0).
 * Validates batch eligibility and price server-side, idempotently provisions
 * active enrollment, writes a zero-amount SUCCESS order record for financial auditability,
 * and notifies the student.
 */
export async function enrollStudentInFreeBatch(studentId: string, batchIdentifier: string) {
  // 1. Locate batch by ID or code
  const batch = await prisma.batch.findFirst({
    where: {
      OR: [{ id: batchIdentifier }, { code: batchIdentifier }],
    },
    select: {
      id: true,
      name: true,
      code: true,
      status: true,
      price: true,
      originalPrice: true,
      isPurchasable: true,
    },
  });

  if (!batch) {
    throw new CommerceOrderError("Batch not found.", "BATCH_NOT_FOUND");
  }

  // 2. Validate batch is published and enrollment is open
  if (batch.isPurchasable === false) {
    throw new CommerceOrderError("Enrollment for this batch is currently closed.", "ENROLLMENT_CLOSED");
  }
  if (batch.status === "ARCHIVED") {
    throw new CommerceOrderError("This batch is no longer available.", "BATCH_ARCHIVED");
  }

  // 3. Verify server-side that the selling price is strictly zero
  if (batch.price !== 0) {
    throw new CommerceOrderError(
      "This is a paid batch. Please complete payment through checkout to enroll.",
      "PAYMENT_REQUIRED"
    );
  }

  // 4. Validate student profile
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { user: { select: { id: true, name: true, email: true, phone: true } } },
  });

  if (!student) {
    throw new CommerceOrderError("Student profile not found.", "STUDENT_NOT_FOUND");
  }

  // 5. Idempotent check: if already active, do not duplicate records
  const existingEnrollment = await prisma.batchEnrollment.findUnique({
    where: {
      batchId_studentId: {
        batchId: batch.id,
        studentId: student.id,
      },
    },
  });

  if (existingEnrollment && existingEnrollment.status === "ACTIVE") {
    return {
      success: true,
      alreadyEnrolled: true,
      batchId: batch.id,
      batchName: batch.name,
      message: "You are already enrolled in this batch.",
      enrollment: existingEnrollment,
    };
  }

  // 6. Generate order & invoice numbers
  const orderNumber = await generateOrderNumber();
  const invoiceNumber = await generateInvoiceNumber();

  // 7. Atomic transaction: create BatchOrder (status: SUCCESS, provider: FREE), PaymentRecord, and upsert BatchEnrollment
  const [batchOrder, enrollment] = await prisma.$transaction(async (tx) => {
    const order = await tx.batchOrder.create({
      data: {
        orderNumber,
        invoiceNumber,
        studentId: student.id,
        batchId: batch.id,
        originalAmount: batch.originalPrice ?? 0,
        discountAmount: batch.originalPrice ?? 0,
        amount: 0,
        currency: "INR",
        status: "SUCCESS",
        gatewayProvider: "FREE",
        gatewayOrderId: `FREE_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      },
    });

    await tx.paymentRecord.create({
      data: {
        orderId: order.id,
        amount: 0,
        currency: "INR",
        gatewayProvider: "FREE",
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: `FREE_CLAIM_${order.id}`,
        status: "SUCCESS",
        completedAt: new Date(),
      },
    });

    const enrolled = await tx.batchEnrollment.upsert({
      where: {
        batchId_studentId: {
          batchId: batch.id,
          studentId: student.id,
        },
      },
      create: {
        batchId: batch.id,
        studentId: student.id,
        status: "ACTIVE",
        orderId: order.id,
      },
      update: {
        status: "ACTIVE",
        droppedAt: null,
        orderId: order.id,
      },
    });

    return [order, enrolled];
  });

  // 8. Dispatch Welcome & Enrollment Notification Email
  try {
    await notifyEnrollment({
      idempotencyKey: `free_enrollment:${enrollment.id}`,
      kind: "BATCH",
      studentUserId: student.userId,
      studentName: student.user.name,
      studentEmail: student.user.email,
      productName: batch.name,
    });
  } catch (emailErr) {
    console.error("[commerce] Failed to dispatch free enrollment email:", emailErr);
  }

  // 9. Dispatch In-App Notification
  try {
    await prisma.notification.create({
      data: {
        userId: student.userId,
        title: "Enrolled in Batch! 🎉",
        body: `You have successfully enrolled in ${batch.name}. Happy learning!`,
        type: "GENERAL",
        category: "SYSTEM",
        channel: "IN_APP",
        deepLink: `/courses/${batch.id}`,
        idempotencyKey: `notif_free_enroll_${batch.id}_${student.id}`,
      },
    });
  } catch (notifErr) {
    console.error("[commerce] In-app notification creation error:", notifErr);
  }

  // 10. CRM Activity Tracking
  try {
    const { recordActivity, syncCategoryToOutreach } = await import("@/lib/crm/lead-category");
    const category = await recordActivity({
      studentId: student.id,
      type: "PAYMENT_SUCCESS",
      batchId: batch.id,
    });
    await syncCategoryToOutreach(student.id, category);
  } catch (err) {
    console.error("Activity tracking error (free batch enrollment):", err);
  }

  return {
    success: true,
    alreadyEnrolled: false,
    batchId: batch.id,
    batchName: batch.name,
    message: `Successfully enrolled in ${batch.name}!`,
    orderNumber: batchOrder.orderNumber,
    enrollment,
  };
}

