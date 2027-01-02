import type { Metadata } from "next";
import Link from "next/link";
import { requireStudentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { PaymentCheckButton } from "@/components/student/PaymentCheckButton";
import { FAILED_DEBIT_WORKING_DAYS, addWorkingDays, refundWorkingDays } from "@/lib/commerce/payment-messages";

export const metadata: Metadata = {
  title: "Billing History & Invoices",
};

const day = (d: Date) =>
  d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dayTime = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

const STATUS_LABEL: Record<string, string> = {
  SUCCESS: "Paid",
  PENDING: "Not confirmed",
  FAILED: "Failed",
  CANCELLED: "Not completed",
  REFUNDED: "Refunded",
  PARTIALLY_REFUNDED: "Partly refunded",
};

const ATTEMPT_LABEL: Record<string, string> = {
  SUCCESS: "Successful",
  PENDING: "Not paid yet",
  PROCESSING: "Waiting for the bank",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
};

type Attempt = { id: string; label: string; status: string; method: string | null; reason: string | null; at: Date; paymentId: string | null };
type RefundLine = { id: string; text: string };

const STATUS_STYLE: Record<string, string> = {
  SUCCESS: "bg-primary/10 text-primary",
  PENDING: "bg-secondary/10 text-secondary",
  FAILED: "bg-error/10 text-error",
  REFUNDED: "bg-error/10 text-error",
  PARTIALLY_REFUNDED: "bg-amber-500/10 text-amber-600",
};

function refundLine(
  r: { id: string; amount: number; status: string; createdAt: Date; updatedAt: Date; reason: string | null },
  o: { notes: unknown; paymentRecords: { status: string; method: string | null }[] }
): RefundLine {
  const amount = `₹${r.amount.toLocaleString("en-IN")}`;
  const why = r.reason ? ` Reason: ${r.reason}.` : "";
  if (r.status === "FAILED") return { id: r.id, text: `Refund of ${amount} did not go through. Our team will contact you.` };
  if (r.status === "SUCCESS") {
    const arn = (o.notes as { refunds?: Record<string, { arn?: string | null }> } | null)?.refunds?.[r.id]?.arn;
    return { id: r.id, text: `Refund of ${amount} sent on ${day(r.updatedAt)}.${arn ? ` Bank reference: ${arn}.` : ""}${why}` };
  }
  const method = o.paymentRecords.find((p) => p.status === "SUCCESS")?.method;
  const by = addWorkingDays(r.createdAt, refundWorkingDays(method));
  return { id: r.id, text: `Refund of ${amount} started on ${day(r.createdAt)}. It should reach your account by about ${day(by)}.${why}` };
}

export default async function BillingHistoryPage() {
  const { student } = await requireStudentSession();

  const [subscriptionPayments, batchOrders] = await Promise.all([
    prisma.subscriptionPayment.findMany({
      where: { subscription: { studentId: student.id } },
      include: {
        coupon: { select: { code: true } },
        refunds: true,
        subscription: { select: { plan: true, billingCycle: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.batchOrder.findMany({
      where: { studentId: student.id },
      include: {
        coupon: { select: { code: true } },
        refunds: { orderBy: { createdAt: "asc" } },
        batch: { select: { id: true, name: true } },
        paymentRecords: { orderBy: { initiatedAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const items = [
    ...subscriptionPayments.map((p) => ({
      id: p.id,
      title: `${p.subscription.plan} Plan (${p.subscription.billingCycle})`,
      amount: p.amount,
      status: p.status,
      couponCode: p.coupon?.code ?? null,
      invoiceNumber: p.invoiceNumber,
      orderNumber: null,
      refundedAmount: p.refunds
        .filter((r) => r.status === "SUCCESS")
        .reduce((sum, r) => sum + r.amount, 0),
      createdAt: p.createdAt,
      invoiceUrl: p.invoiceNumber ? `/subscription/billing/${p.id}` : null,
      failureReason: p.failureReason,
      attempts: [] as Attempt[],
      refundLines: [] as RefundLine[],
      refundPending: false,
      checkBatchId: null as string | null,
    })),
    ...batchOrders.map((o) => ({
      id: o.id,
      title: o.batch.name,
      amount: o.amount,
      status: o.status,
      couponCode: o.coupon?.code ?? null,
      invoiceNumber: o.invoiceNumber,
      orderNumber: o.orderNumber,
      refundedAmount: o.refunds
        .filter((r) => r.status === "SUCCESS")
        .reduce((sum, r) => sum + r.amount, 0),
      createdAt: o.createdAt,
      invoiceUrl: o.invoiceNumber ? `/orders/${o.id}/receipt` : null,
      failureReason: o.failureReason,
      attempts: o.paymentRecords
        .filter((r) => r.gatewayPaymentId && o.amount > 0)
        .map((r) => ({
          id: r.id,
          label: ATTEMPT_LABEL[r.status] ?? r.status,
          status: r.status,
          method: r.method,
          reason: r.failureReason,
          at: r.initiatedAt,
          paymentId: r.gatewayPaymentId,
        })),
      refundLines: o.refunds.map((r) => refundLine(r, o)),
      refundPending: o.refunds.some((r) => r.status === "PENDING"),
      checkBatchId: o.gatewayProvider === "CASHFREE" && o.status === "PENDING" ? o.batch.id : null,
    })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return (
    <div className="space-y-stack-lg max-w-3xl">
      <div>
        <p className="mb-2">
          <Link href="/subscription" className="text-label-sm text-primary hover:underline">
            &larr; Back to Subscription
          </Link>
        </p>
        <h1 className="font-headline-lg text-headline-lg text-on-surface">Billing History &amp; Receipts</h1>
        <p className="text-on-surface-variant font-body-md mt-1">
          Every payment on your account: what went through, what failed and why, refunds and receipts.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center text-on-surface-variant font-body-md">
          No transactions yet.
        </div>
      ) : (
        <div className="glass-card rounded-2xl divide-y divide-outline-variant/20">
          {items.map((item) => (
            <div key={item.id} className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-label-md text-label-md text-on-surface font-bold">
                  {item.title}
                </p>
                <p className="font-label-sm text-on-surface mt-0.5">
                  ₹{item.amount.toLocaleString("en-IN")}
                  {item.couponCode && (
                    <span className="text-label-sm text-emerald-600 font-medium"> · Coupon {item.couponCode}</span>
                  )}
                </p>
                <p className="text-label-sm text-on-surface-variant mt-0.5">
                  {item.createdAt.toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    timeZone: "Asia/Kolkata",
                  })}
                  {item.invoiceNumber && <> · {item.invoiceNumber}</>}
                  {item.orderNumber && <> · {item.orderNumber}</>}
                </p>
                {item.refundedAmount > 0 && item.refundLines.length === 0 && (
                  <p className="text-label-sm text-error mt-0.5">
                    ₹{item.refundedAmount.toLocaleString("en-IN")} refunded
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span
                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                    STATUS_STYLE[item.status] ?? "bg-surface-container text-on-surface-variant"
                  }`}
                >
                  {item.refundPending ? "Refund started" : STATUS_LABEL[item.status] ?? item.status}
                </span>
                {["SUCCESS", "REFUNDED", "PARTIALLY_REFUNDED"].includes(item.status) && item.invoiceUrl && (
                  <Link
                    href={item.invoiceUrl}
                    className="text-label-md text-primary hover:underline font-bold"
                  >
                    View receipt
                  </Link>
                )}
              </div>
            </div>

            {(item.status === "FAILED" || item.status === "CANCELLED") && item.failureReason && (
              <p className="text-label-sm text-error">{item.failureReason}</p>
            )}
            {item.status === "FAILED" && item.attempts.length > 0 && (
              <p className="text-label-sm text-on-surface-variant">
                If money was deducted, your bank returns it on its own, usually by{" "}
                {day(addWorkingDays(item.attempts[item.attempts.length - 1]!.at, FAILED_DEBIT_WORKING_DAYS))}.
              </p>
            )}
            {item.refundLines.map((r) => (
              <p key={r.id} className="text-label-sm text-on-surface">
                {r.text}
              </p>
            ))}
            {item.checkBatchId && <PaymentCheckButton batchId={item.checkBatchId} />}

            {item.attempts.length > 0 && (
              <details className="text-label-sm text-on-surface-variant">
                <summary className="cursor-pointer text-primary">
                  Payment details ({item.attempts.length} {item.attempts.length === 1 ? "try" : "tries"})
                </summary>
                <ul className="mt-2 space-y-2 border-l border-outline-variant/40 pl-3">
                  {item.attempts.map((a) => (
                    <li key={a.id}>
                      <span className="font-bold text-on-surface">{a.label}</span> · {dayTime(a.at)}
                      {a.method && <> · {a.method}</>}
                      {a.reason && <span className="block">{a.reason}</span>}
                      <span className="block font-mono break-all">Payment ID: {a.paymentId}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
