/** Plain wording for the student: why a payment failed and when money comes back. Pure functions (client-safe). */

type AttemptLike = {
  payment_status?: string;
  payment_group?: string | null;
  payment_method?: unknown;
  payment_message?: string | null;
  error_details?: { error_code?: string; error_description?: string; error_reason?: string; error_source?: string } | null;
};

const REASONS: [RegExp, string][] = [
  [/insufficient|low.?balance|not.?enough/i, "Not enough balance in the bank account or card."],
  [/incorrect.?(pin|otp)|invalid.?(pin|otp)|wrong.?(pin|otp)|otp.?(fail|expire|incorrect)|pin.?incorrect/i, "The UPI PIN or OTP was wrong."],
  [/limit/i, "Your bank's payment limit was crossed. Try another account or payment method."],
  [/time.?d?.?out|expired|no.?response/i, "The payment was not approved in time."],
  [/invalid.?(vpa|upi)|vpa.?(not|invalid)/i, "The UPI ID was not correct."],
  [/card.*(expired|blocked|invalid|not.?(active|enabled))|invalid.?card|do.?not.?honou?r/i, "The bank did not accept this card."],
  [/cancel|dropped|abandon|declined.?by.?(user|customer)|rejected.?by.?(user|customer)/i, "The payment was cancelled before it was completed."],
  [/risk|fraud|blocked/i, "The bank stopped this payment for security reasons."],
  [/down|unavailable|technical|issuer|bank/i, "The bank or UPI app had a technical problem."],
];

export function failureReason(p: AttemptLike): string {
  if (p.payment_status === "USER_DROPPED" || p.payment_status === "CANCELLED") {
    return "The payment was cancelled before it was completed.";
  }
  const e = p.error_details;
  const raw = [e?.error_reason, e?.error_code, e?.error_description, p.payment_message].filter(Boolean).join(" ").replace(/_/g, " ");
  const hit = REASONS.find(([re]) => re.test(raw));
  return hit?.[1] ?? e?.error_description ?? p.payment_message ?? "The bank did not approve this payment.";
}

/** UPI / CARD / NETBANKING / … from Cashfree's payment_group or payment_method. */
export function paymentMethodName(p: AttemptLike): string | null {
  const group = (p.payment_group || (p.payment_method && typeof p.payment_method === "object" ? Object.keys(p.payment_method)[0] : "") || "").toLowerCase();
  if (!group) return null;
  if (group.includes("upi")) return "UPI";
  if (group.includes("card")) return "CARD";
  if (group.includes("net")) return "NETBANKING";
  if (group.includes("wallet") || group === "app") return "WALLET";
  return group.replace(/_/g, " ").toUpperCase();
}

export function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from);
  while (days > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days--;
  }
  return d;
}

/** Longest usual bank time per Cashfree's refund guide: UPI 5, card 7, others 10 working days. */
export function refundWorkingDays(method: string | null | undefined): number {
  if (method === "UPI") return 5;
  if (method === "CARD") return 7;
  return 10;
}

/** A failed payment whose money was still debited is returned by the bank on its own, usually within 5 working days. */
export const FAILED_DEBIT_WORKING_DAYS = 5;
