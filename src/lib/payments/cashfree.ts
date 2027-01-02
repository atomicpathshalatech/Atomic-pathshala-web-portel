import "server-only";
import crypto from "crypto";

/**
 * Cashfree Payment Gateway (API v2025-01-01) — plain HTTPS calls, no SDK.
 * Keys live only on the server. CASHFREE_ENV must be set to "production"
 * explicitly for real money; anything else talks to the test server.
 */
const API_VERSION = "2025-01-01";
const TIMEOUT_MS = 15_000;

export type CashfreeMode = "sandbox" | "production";

export function cashfreeMode(): CashfreeMode {
  return process.env.CASHFREE_ENV?.trim().toLowerCase() === "production" ? "production" : "sandbox";
}

function baseUrl(): string {
  // The override exists for automated tests only and can never redirect live payments.
  if (process.env.CASHFREE_TEST_BASE_URL && cashfreeMode() === "sandbox" && process.env.NODE_ENV !== "production") {
    return process.env.CASHFREE_TEST_BASE_URL;
  }
  return cashfreeMode() === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
}

export function isCashfreeConfigured(): boolean {
  return Boolean(process.env.CASHFREE_APP_ID?.trim() && process.env.CASHFREE_SECRET_KEY?.trim());
}

export class CashfreeApiError extends Error {
  constructor(message: string, public httpStatus: number, public code?: string) {
    super(message);
    this.name = "CashfreeApiError";
  }
}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  if (!isCashfreeConfigured()) throw new CashfreeApiError("Cashfree is not configured.", 503, "not_configured");
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-api-version": API_VERSION,
      "x-client-id": process.env.CASHFREE_APP_ID!.trim(),
      "x-client-secret": process.env.CASHFREE_SECRET_KEY!.trim(),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json: any = await res.json().catch(() => null);
  if (!res.ok) throw new CashfreeApiError(json?.message || `Cashfree returned HTTP ${res.status}`, res.status, json?.code);
  return json as T;
}

export type CashfreeOrder = {
  order_id: string;
  cf_order_id: string;
  order_amount: number;
  order_currency: string;
  order_status: "ACTIVE" | "PAID" | "EXPIRED" | "TERMINATED" | "TERMINATION_REQUESTED" | string;
  payment_session_id: string;
};

export type CashfreePayment = {
  cf_payment_id: string | number;
  payment_status: "SUCCESS" | "FAILED" | "PENDING" | "NOT_ATTEMPTED" | "USER_DROPPED" | "CANCELLED" | "VOID" | string;
  payment_amount?: number;
  payment_group?: string;
  payment_method?: Record<string, unknown> | string | null;
  payment_message?: string | null;
  payment_time?: string | null;
  payment_completion_time?: string | null;
  bank_reference?: string | null;
  error_details?: {
    error_code?: string;
    error_description?: string;
    error_reason?: string;
    error_source?: string;
  } | null;
};

export type CashfreeRefund = {
  cf_refund_id: string;
  refund_id: string;
  refund_amount: number;
  refund_status: "SUCCESS" | "PENDING" | "PENDING_APPROVAL" | "CANCELLED" | "ONHOLD" | "REJECTED" | string;
  refund_arn?: string | null;
  processed_at?: string | null;
  status_description?: string | null;
};

const id = encodeURIComponent;

export const cashfree = {
  createOrder: (body: unknown) => call<CashfreeOrder>("POST", "/orders", body),
  getOrder: (orderId: string) => call<CashfreeOrder>("GET", `/orders/${id(orderId)}`),
  getPayments: (orderId: string) => call<CashfreePayment[]>("GET", `/orders/${id(orderId)}/payments`),
  terminateOrder: (orderId: string) => call<CashfreeOrder>("PATCH", `/orders/${id(orderId)}`, { order_status: "TERMINATED" }),
  createRefund: (orderId: string, body: unknown) => call<CashfreeRefund>("POST", `/orders/${id(orderId)}/refunds`, body),
  getRefund: (orderId: string, refundId: string) => call<CashfreeRefund>("GET", `/orders/${id(orderId)}/refunds/${id(refundId)}`),
};

/** signature = base64(HMAC-SHA256(x-webhook-timestamp + rawBody, secret key)) */
export function verifyCashfreeSignature(rawBody: string, signature: string, timestamp: string | null | undefined): boolean {
  const secret = process.env.CASHFREE_SECRET_KEY?.trim();
  if (!secret || !signature || !timestamp) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(timestamp + rawBody).digest("base64"));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** "98765 43210", "+91 9876543210", "09876543210" → "9876543210"; null when it isn't an Indian mobile number. */
export function normalizeIndianPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "").replace(/^(?:0|91)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
