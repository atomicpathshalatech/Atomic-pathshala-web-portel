import "server-only";
import crypto from "crypto";
import type {
  PaymentGatewayAdapter,
  GatewayProvider,
  CreateGatewayOrderParams,
  GatewayOrderResult,
  VerifyPaymentParams,
  GatewayVerificationResult,
  InitiateRefundParams,
  GatewayRefundResult,
  WebhookNormalizedEvent,
} from "./types";
import { razorpay, isPaymentGatewayConfigured, verifyOrderPaymentSignature, verifyWebhookSignature } from "@/lib/payments/razorpay";

export class PaymentAdapterError extends Error {
  constructor(message: string, public provider: GatewayProvider, public code?: string) {
    super(`[${provider}] ${message}`);
    this.name = "PaymentAdapterError";
  }
}

/**
 * Constant-time comparison for cryptographic signature verification.
 */
function safeTimingCompare(expected: string, actual: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ----------------------------------------------------------------------------
// 1. RAZORPAY ADAPTER
// ----------------------------------------------------------------------------
export class RazorpayAdapter implements PaymentGatewayAdapter {
  readonly provider: GatewayProvider = "RAZORPAY";

  isConfigured(): boolean {
    return isPaymentGatewayConfigured();
  }

  async createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("Razorpay credentials are not configured.", this.provider);
    }

    try {
      const order = await razorpay.orders.create({
        amount: Math.round(params.amount * 100), // paise
        currency: params.currency || "INR",
        receipt: params.orderNumber,
        notes: {
          internalOrderId: params.orderId,
          orderNumber: params.orderNumber,
          studentId: params.customer.id,
          ...(params.notes || {}),
        },
      });

      return {
        gatewayProvider: this.provider,
        gatewayOrderId: order.id,
        amount: params.amount,
        currency: params.currency || "INR",
        keyId: process.env.RAZORPAY_KEY_ID,
        clientPayload: {
          razorpayOrderId: order.id,
          amountPaise: Math.round(params.amount * 100),
          currency: params.currency || "INR",
        },
      };
    } catch (err: any) {
      throw new PaymentAdapterError(err?.message || "Failed to create Razorpay order", this.provider);
    }
  }

  async verifyPayment(params: VerifyPaymentParams): Promise<GatewayVerificationResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("Razorpay credentials are not configured.", this.provider);
    }

    if (!params.gatewaySignature) {
      return {
        success: false,
        gatewayPaymentId: params.gatewayPaymentId,
        gatewayOrderId: params.gatewayOrderId,
        status: "FAILED",
        failureReason: "Missing signature",
      };
    }

    const valid = verifyOrderPaymentSignature({
      orderId: params.gatewayOrderId,
      paymentId: params.gatewayPaymentId,
      signature: params.gatewaySignature,
    });

    if (!valid) {
      return {
        success: false,
        gatewayPaymentId: params.gatewayPaymentId,
        gatewayOrderId: params.gatewayOrderId,
        status: "FAILED",
        failureReason: "Invalid cryptographic signature",
      };
    }

    return {
      success: true,
      gatewayPaymentId: params.gatewayPaymentId,
      gatewayOrderId: params.gatewayOrderId,
      status: "SUCCESS",
    };
  }

  async initiateRefund(params: InitiateRefundParams): Promise<GatewayRefundResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("Razorpay credentials are not configured.", this.provider);
    }

    if (!params.gatewayPaymentId) {
      throw new PaymentAdapterError("gatewayPaymentId is required for gateway refund.", this.provider);
    }

    try {
      const refund = await razorpay.payments.refund(params.gatewayPaymentId, {
        amount: Math.round(params.amount * 100), // paise
        notes: params.reason ? { reason: params.reason } : undefined,
      });

      return {
        gatewayRefundId: refund.id,
        status: refund.status === "processed" ? "SUCCESS" : "PENDING",
        amount: params.amount,
      };
    } catch (err: any) {
      throw new PaymentAdapterError(err?.message || "Failed to initiate Razorpay refund", this.provider);
    }
  }

  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    return verifyWebhookSignature(rawBody, signature);
  }

  parseWebhookEvent(rawBody: string, _headers?: Record<string, any>): WebhookNormalizedEvent | null {
    try {
      const payload = JSON.parse(rawBody);
      const event: string = payload?.event || "";

      let eventType: WebhookNormalizedEvent["eventType"] = "OTHER";
      if (event === "payment.captured" || event === "order.paid") {
        eventType = "PAYMENT_SUCCESS";
      } else if (event === "payment.failed") {
        eventType = "PAYMENT_FAILED";
      } else if (event === "refund.processed") {
        eventType = "REFUND_SUCCESS";
      } else if (event === "refund.failed") {
        eventType = "REFUND_FAILED";
      }

      const paymentEntity = payload?.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id || payload?.payload?.order?.entity?.id;
      const paymentId = paymentEntity?.id;
      const amount = paymentEntity?.amount ? paymentEntity.amount / 100 : undefined;

      const eventId = payload?.id || `${event}_${orderId || paymentId || Date.now()}`;

      return {
        provider: this.provider,
        eventId,
        eventType,
        gatewayOrderId: orderId,
        gatewayPaymentId: paymentId,
        amount,
        rawPayload: payload,
      };
    } catch {
      return null;
    }
  }
}

// ----------------------------------------------------------------------------
// 2. CASHFREE ADAPTER (Live PG API v2023-08-01 Integration)
// ----------------------------------------------------------------------------
const CASHFREE_API_VERSION = "2023-08-01";
const CASHFREE_WEBHOOK_TOLERANCE_SEC = 300; // 5-minute replay-attack window

function getCashfreeEnv(): "sandbox" | "production" {
  const explicit = (process.env.CASHFREE_ENV || process.env.CASHFREE_ENVIRONMENT || "").trim().toLowerCase();
  if (explicit === "sandbox" || explicit === "test") return "sandbox";
  if (explicit === "production" || explicit === "prod" || explicit === "live") return "production";
  if (process.env.CASHFREE_APP_ID?.startsWith("TEST")) return "sandbox";
  return "production";
}

function getCashfreeBaseUrl(): string {
  return getCashfreeEnv() === "sandbox"
    ? "https://sandbox.cashfree.com/pg"
    : "https://api.cashfree.com/pg";
}

function getAppBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    "https://www.atomicpathshala.in";
  return raw.replace(/\/+$/, "");
}

function sanitizeCashfreePhone(phone?: string | null): string {
  if (!phone) return "9999999999";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length > 10) return digits.slice(-10);
  return "9999999999";
}

function getHeaderCaseInsensitive(headers: Record<string, any> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === "string" && v.trim()) {
      return v.trim();
    }
  }
  return undefined;
}

export class CashfreeAdapter implements PaymentGatewayAdapter {
  readonly provider: GatewayProvider = "CASHFREE";

  isConfigured(): boolean {
    return Boolean(process.env.CASHFREE_APP_ID && process.env.CASHFREE_SECRET_KEY);
  }

  private getAuthHeaders(): Record<string, string> {
    return {
      "x-client-id": process.env.CASHFREE_APP_ID || "",
      "x-client-secret": process.env.CASHFREE_SECRET_KEY || "",
      "x-api-version": CASHFREE_API_VERSION,
      "Content-Type": "application/json",
    };
  }

  async createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError(
        "Cashfree gateway credentials (CASHFREE_APP_ID, CASHFREE_SECRET_KEY) are not configured.",
        this.provider
      );
    }

    const baseUrl = getCashfreeBaseUrl();
    const appBaseUrl = getAppBaseUrl();
    const cashfreeEnv = getCashfreeEnv();
    const batchId = params.notes?.batchId || "";
    const returnUrl = batchId
      ? `${appBaseUrl}/checkout/${encodeURIComponent(batchId)}?order_id={order_id}`
      : `${appBaseUrl}/courses?order_id={order_id}`;
    const notifyUrl = `${appBaseUrl}/api/webhooks/cashfree`;

    const orderAmount = Number(params.amount.toFixed(2));
    const safeOrderId = params.orderNumber.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 50);

    try {
      const res = await fetch(`${baseUrl}/orders`, {
        method: "POST",
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          order_id: safeOrderId,
          order_amount: orderAmount,
          order_currency: params.currency || "INR",
          customer_details: {
            customer_id: params.customer.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 50),
            customer_name: (params.customer.name || "Student").slice(0, 100),
            customer_email: params.customer.email || "student@atomicpathshala.in",
            customer_phone: sanitizeCashfreePhone(params.customer.phone),
          },
          order_meta: {
            return_url: returnUrl,
            notify_url: notifyUrl,
          },
          order_note: (params.notes?.batchName || `Order ${safeOrderId}`).slice(0, 200),
          order_tags: {
            internalOrderId: params.orderId,
            batchId: batchId || "batch",
            studentId: params.customer.id,
          },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.payment_session_id) {
        throw new PaymentAdapterError(
          data?.message || `Cashfree order creation failed (HTTP ${res.status})`,
          this.provider,
          data?.code
        );
      }

      return {
        gatewayProvider: this.provider,
        gatewayOrderId: data.order_id,
        amount: orderAmount,
        currency: data.order_currency || params.currency || "INR",
        keyId: process.env.CASHFREE_APP_ID,
        clientPayload: {
          orderId: data.order_id,
          cfOrderId: data.cf_order_id,
          paymentSessionId: data.payment_session_id,
          cashfreeEnv,
        },
      };
    } catch (err: any) {
      if (err instanceof PaymentAdapterError) throw err;
      throw new PaymentAdapterError(err?.message || "Failed to create Cashfree order", this.provider);
    }
  }

  async verifyPayment(params: VerifyPaymentParams): Promise<GatewayVerificationResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("Cashfree gateway credentials are not configured.", this.provider);
    }

    const baseUrl = getCashfreeBaseUrl();
    const encodedOrderId = encodeURIComponent(params.gatewayOrderId);

    try {
      const [orderRes, paymentsRes] = await Promise.all([
        fetch(`${baseUrl}/orders/${encodedOrderId}`, {
          method: "GET",
          headers: this.getAuthHeaders(),
        }),
        fetch(`${baseUrl}/orders/${encodedOrderId}/payments`, {
          method: "GET",
          headers: this.getAuthHeaders(),
        }),
      ]);

      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) {
        return {
          success: false,
          gatewayPaymentId: params.gatewayPaymentId || "",
          gatewayOrderId: params.gatewayOrderId,
          status: "FAILED",
          failureReason: orderData?.message || `Cashfree order lookup failed (HTTP ${orderRes.status})`,
        };
      }

      const paymentsData = await paymentsRes.json().catch(() => []);
      const paymentsList = Array.isArray(paymentsData) ? paymentsData : [];
      const successfulPayment =
        paymentsList.find((p: any) => p?.payment_status === "SUCCESS") || paymentsList[0];

      const resolvedPaymentId = successfulPayment?.cf_payment_id
        ? String(successfulPayment.cf_payment_id)
        : params.gatewayPaymentId || "";

      if (orderData.order_status !== "PAID") {
        const isPending = orderData.order_status === "ACTIVE";
        return {
          success: false,
          gatewayPaymentId: resolvedPaymentId,
          gatewayOrderId: orderData.order_id || params.gatewayOrderId,
          amount: orderData.order_amount != null ? Number(orderData.order_amount) : undefined,
          status: isPending ? "PENDING" : "FAILED",
          failureReason: isPending
            ? "Payment is still pending confirmation."
            : `Cashfree order status is ${orderData.order_status || "UNKNOWN"}`,
        };
      }

      if (orderData.order_currency && orderData.order_currency !== "INR") {
        return {
          success: false,
          gatewayPaymentId: resolvedPaymentId,
          gatewayOrderId: orderData.order_id || params.gatewayOrderId,
          status: "FAILED",
          failureReason: `Unexpected currency: ${orderData.order_currency}`,
        };
      }

      return {
        success: true,
        gatewayPaymentId: resolvedPaymentId,
        gatewayOrderId: orderData.order_id || params.gatewayOrderId,
        amount: orderData.order_amount != null ? Number(orderData.order_amount) : undefined,
        status: "SUCCESS",
        method: successfulPayment?.payment_group || undefined,
      };
    } catch (err: any) {
      return {
        success: false,
        gatewayPaymentId: params.gatewayPaymentId || "",
        gatewayOrderId: params.gatewayOrderId,
        status: "FAILED",
        failureReason: err?.message || "Cashfree verification request failed",
      };
    }
  }

  async initiateRefund(params: InitiateRefundParams): Promise<GatewayRefundResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("Cashfree credentials are not configured.", this.provider);
    }

    if (!params.gatewayOrderId) {
      throw new PaymentAdapterError("gatewayOrderId is required for Cashfree refund.", this.provider);
    }

    const baseUrl = getCashfreeBaseUrl();
    const refundId =
      params.refundId ||
      `REF_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    try {
      const res = await fetch(`${baseUrl}/orders/${encodeURIComponent(params.gatewayOrderId)}/refunds`, {
        method: "POST",
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          refund_amount: Number(params.amount.toFixed(2)),
          refund_id: refundId.slice(0, 40),
          refund_note: (params.reason || "Admin initiated refund").slice(0, 100),
          refund_speed: "STANDARD",
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new PaymentAdapterError(
          data?.message || `Cashfree refund failed (HTTP ${res.status})`,
          this.provider,
          data?.code
        );
      }

      const cfStatus = String(data?.refund_status || "PENDING").toUpperCase();
      let status: GatewayRefundResult["status"] = "PENDING";
      if (cfStatus === "SUCCESS") status = "SUCCESS";
      else if (cfStatus === "CANCELLED" || cfStatus === "FAILED") status = "FAILED";

      return {
        gatewayRefundId: data?.cf_refund_id ? String(data.cf_refund_id) : data?.refund_id || refundId,
        status,
        amount: data?.refund_amount != null ? Number(data.refund_amount) : params.amount,
        failureReason: status === "FAILED" ? data?.status_description || "Refund failed" : undefined,
      };
    } catch (err: any) {
      if (err instanceof PaymentAdapterError) throw err;
      throw new PaymentAdapterError(err?.message || "Failed to initiate Cashfree refund", this.provider);
    }
  }

  verifyWebhookSignature(rawBody: string, signature: string, headers?: Record<string, any>): boolean {
    const secret = process.env.CASHFREE_SECRET_KEY;
    if (!secret || !signature) return false;

    const timestamp = getHeaderCaseInsensitive(headers, "x-webhook-timestamp");
    if (!timestamp) return false;

    // Replay-attack protection: reject timestamps outside +/- 5 minutes
    const parsedTs = Number(timestamp);
    if (!Number.isFinite(parsedTs)) return false;
    const tsSeconds = parsedTs > 1e12 ? Math.floor(parsedTs / 1000) : parsedTs;
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSeconds - tsSeconds) > CASHFREE_WEBHOOK_TOLERANCE_SEC) {
      return false;
    }

    const signedPayload = `${timestamp}${rawBody}`;
    const computed = crypto.createHmac("sha256", secret).update(signedPayload).digest("base64");
    return safeTimingCompare(computed, signature);
  }

  parseWebhookEvent(rawBody: string): WebhookNormalizedEvent | null {
    try {
      const payload = JSON.parse(rawBody);
      const type: string = payload?.type || "";
      let eventType: WebhookNormalizedEvent["eventType"] = "OTHER";

      if (type === "PAYMENT_SUCCESS_WEBHOOK") {
        eventType = "PAYMENT_SUCCESS";
      } else if (type === "PAYMENT_FAILED_WEBHOOK" || type === "PAYMENT_USER_DROPPED_WEBHOOK") {
        eventType = "PAYMENT_FAILED";
      } else if (type === "REFUND_SUCCESS_WEBHOOK") {
        eventType = "REFUND_SUCCESS";
      } else if (type === "REFUND_FAILED_WEBHOOK") {
        eventType = "REFUND_FAILED";
      } else if (type === "REFUND_STATUS_WEBHOOK") {
        const rStatus = String(payload?.data?.refund?.refund_status || "").toUpperCase();
        if (rStatus === "SUCCESS") eventType = "REFUND_SUCCESS";
        else if (rStatus === "FAILED" || rStatus === "CANCELLED") eventType = "REFUND_FAILED";
      }

      const orderId = payload?.data?.order?.order_id || payload?.data?.refund?.order_id;
      const paymentId = payload?.data?.payment?.cf_payment_id
        ? String(payload.data.payment.cf_payment_id)
        : payload?.data?.refund?.cf_payment_id
        ? String(payload.data.refund.cf_payment_id)
        : undefined;
      const refundId = payload?.data?.refund?.cf_refund_id
        ? String(payload.data.refund.cf_refund_id)
        : payload?.data?.refund?.refund_id
        ? String(payload.data.refund.refund_id)
        : undefined;

      const rawAmount =
        payload?.data?.payment?.payment_amount ??
        payload?.data?.order?.order_amount ??
        payload?.data?.refund?.refund_amount;
      const amount = rawAmount != null ? Number(rawAmount) : undefined;

      const eventId = payload?.event_time
        ? `${type}_${orderId || refundId || "evt"}_${payload.event_time}`
        : `${type}_${orderId || refundId || Date.now()}`;

      return {
        provider: this.provider,
        eventId,
        eventType,
        gatewayOrderId: orderId,
        gatewayPaymentId: paymentId,
        gatewayRefundId: refundId,
        amount,
        rawPayload: payload,
      };
    } catch {
      return null;
    }
  }
}

// ----------------------------------------------------------------------------
// 3. PAYU ADAPTER (Ready for Future Gateway Activation)
// ----------------------------------------------------------------------------
export class PayUAdapter implements PaymentGatewayAdapter {
  readonly provider: GatewayProvider = "PAYU";

  isConfigured(): boolean {
    return Boolean(process.env.PAYU_KEY && process.env.PAYU_SALT);
  }

  async createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("PayU gateway credentials (PAYU_KEY, PAYU_SALT) are not configured.", this.provider);
    }
    throw new PaymentAdapterError("PayU adapter live integration is awaiting gateway activation credentials.", this.provider);
  }

  async verifyPayment(params: VerifyPaymentParams): Promise<GatewayVerificationResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("PayU credentials are not configured.", this.provider);
    }
    return {
      success: false,
      gatewayPaymentId: params.gatewayPaymentId,
      gatewayOrderId: params.gatewayOrderId,
      status: "FAILED",
      failureReason: "PayU verification requires live credentials.",
    };
  }

  async initiateRefund(_params: InitiateRefundParams): Promise<GatewayRefundResult> {
    if (!this.isConfigured()) {
      throw new PaymentAdapterError("PayU credentials are not configured.", this.provider);
    }
    throw new PaymentAdapterError("PayU refund requires live credentials.", this.provider);
  }

  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const salt = process.env.PAYU_SALT;
    if (!salt || !signature) return false;
    const computed = crypto.createHash("sha512").update(`${rawBody}|${salt}`).digest("hex");
    return safeTimingCompare(computed, signature);
  }

  parseWebhookEvent(rawBody: string): WebhookNormalizedEvent | null {
    try {
      const payload = JSON.parse(rawBody);
      const status = payload?.status;
      let eventType: WebhookNormalizedEvent["eventType"] = "OTHER";
      if (status === "success") eventType = "PAYMENT_SUCCESS";
      else if (status === "failure") eventType = "PAYMENT_FAILED";

      const orderId = payload?.txnid;
      const paymentId = payload?.mihpayid;
      const eventId = payload?.id || `PAYU_${orderId}_${Date.now()}`;

      return {
        provider: this.provider,
        eventId,
        eventType,
        gatewayOrderId: orderId,
        gatewayPaymentId: paymentId,
        amount: payload?.amount ? Number(payload.amount) : undefined,
        rawPayload: payload,
      };
    } catch {
      return null;
    }
  }
}

// ----------------------------------------------------------------------------
// 4. FREE ORDER ADAPTER (Instant zero-amount batch fulfillment)
// ----------------------------------------------------------------------------
export class FreeOrderAdapter implements PaymentGatewayAdapter {
  readonly provider: GatewayProvider = "FREE";

  isConfigured(): boolean {
    return true;
  }

  async createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult> {
    if (params.amount > 0) {
      throw new PaymentAdapterError("Free adapter cannot be used for orders with non-zero amounts.", this.provider);
    }
    const gatewayOrderId = `FREE_${params.orderId}`;
    return {
      gatewayProvider: this.provider,
      gatewayOrderId,
      amount: 0,
      currency: "INR",
      clientPayload: { free: true },
    };
  }

  async verifyPayment(params: VerifyPaymentParams): Promise<GatewayVerificationResult> {
    return {
      success: true,
      gatewayPaymentId: `FREE_CLAIM_${params.orderId}`,
      gatewayOrderId: params.gatewayOrderId,
      amount: 0,
      status: "SUCCESS",
      method: "FREE",
    };
  }

  async initiateRefund(): Promise<GatewayRefundResult> {
    return {
      gatewayRefundId: `FREE_REVOKE_${Date.now()}`,
      status: "SUCCESS",
      amount: 0,
    };
  }

  verifyWebhookSignature(): boolean {
    return false;
  }

  parseWebhookEvent(): WebhookNormalizedEvent | null {
    return null;
  }
}

// ----------------------------------------------------------------------------
// 5. OFFLINE MANUAL ADAPTER (Admin manual cash/bank transfers)
// ----------------------------------------------------------------------------
export class OfflineOrderAdapter implements PaymentGatewayAdapter {
  readonly provider: GatewayProvider = "OFFLINE";

  isConfigured(): boolean {
    return true;
  }

  async createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult> {
    return {
      gatewayProvider: this.provider,
      gatewayOrderId: `OFFLINE_${params.orderId}`,
      amount: params.amount,
      currency: params.currency || "INR",
    };
  }

  async verifyPayment(params: VerifyPaymentParams): Promise<GatewayVerificationResult> {
    return {
      success: true,
      gatewayPaymentId: params.gatewayPaymentId || `OFFLINE_REC_${Date.now()}`,
      gatewayOrderId: params.gatewayOrderId,
      status: "SUCCESS",
      method: "OFFLINE",
    };
  }

  async initiateRefund(params: InitiateRefundParams): Promise<GatewayRefundResult> {
    return {
      gatewayRefundId: `OFFLINE_REFUND_${Date.now()}`,
      status: "SUCCESS",
      amount: params.amount,
    };
  }

  verifyWebhookSignature(): boolean {
    return false;
  }

  parseWebhookEvent(): WebhookNormalizedEvent | null {
    return null;
  }
}

// ----------------------------------------------------------------------------
// PROVIDER REGISTRY & FACTORY
// ----------------------------------------------------------------------------
class PaymentProviderRegistry {
  private adapters = new Map<GatewayProvider, PaymentGatewayAdapter>();

  constructor() {
    this.register(new RazorpayAdapter());
    this.register(new CashfreeAdapter());
    this.register(new PayUAdapter());
    this.register(new FreeOrderAdapter());
    this.register(new OfflineOrderAdapter());
  }

  register(adapter: PaymentGatewayAdapter): void {
    this.adapters.set(adapter.provider, adapter);
  }

  getAdapter(provider?: GatewayProvider): PaymentGatewayAdapter {
    const targetProvider = provider || this.getDefaultProvider();
    const adapter = this.adapters.get(targetProvider);
    if (!adapter) {
      throw new Error(`Unsupported payment provider: ${targetProvider}`);
    }
    return adapter;
  }

  getDefaultProvider(): GatewayProvider {
    const envProvider = process.env.PAYMENT_GATEWAY_PROVIDER?.toUpperCase() as GatewayProvider | undefined;
    if (envProvider && this.adapters.has(envProvider)) {
      return envProvider;
    }
    const razorpay = this.adapters.get("RAZORPAY");
    const cashfree = this.adapters.get("CASHFREE");
    if (!razorpay?.isConfigured() && cashfree?.isConfigured()) {
      return "CASHFREE";
    }
    return "RAZORPAY";
  }

  listAvailableProviders(): { provider: GatewayProvider; isConfigured: boolean }[] {
    return Array.from(this.adapters.values()).map((a) => ({
      provider: a.provider,
      isConfigured: a.isConfigured(),
    }));
  }
}

export const paymentRegistry = new PaymentProviderRegistry();
