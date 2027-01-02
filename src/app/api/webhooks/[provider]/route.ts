import { NextRequest, NextResponse } from "next/server";
import { processGatewayWebhook } from "@/lib/commerce/webhook-service";
import type { GatewayProvider } from "@/lib/commerce/types";
import { checkRateLimit, rateLimitResponse } from "@/lib/security/rate-limit";

export const runtime = "nodejs";

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024; // 256 KB guard against payload flooding

const VALID_PROVIDERS: Record<string, GatewayProvider> = {
  razorpay: "RAZORPAY",
  cashfree: "CASHFREE",
  payu: "PAYU",
};

export async function POST(
  request: NextRequest,
  { params }: { params: { provider: string } }
) {
  const rl = await checkRateLimit(request, "GENERAL", `webhook:${params.provider}`);
  if (!rl.success) return rateLimitResponse(rl);

  const providerKey = params.provider?.toLowerCase();
  const provider = VALID_PROVIDERS[providerKey];

  if (!provider) {
    return NextResponse.json({ success: false, error: "Unsupported gateway provider" }, { status: 400 });
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_WEBHOOK_BODY_BYTES) {
    return NextResponse.json({ success: false, error: "Payload too large" }, { status: 413 });
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    return NextResponse.json({ success: false, error: "Payload too large" }, { status: 413 });
  }

  // Extract signature header depending on provider convention
  let signature: string | null = null;
  if (provider === "RAZORPAY") {
    signature = request.headers.get("x-razorpay-signature");
  } else if (provider === "CASHFREE") {
    signature = request.headers.get("x-webhook-signature") || request.headers.get("x-cashfree-signature");
  } else if (provider === "PAYU") {
    signature = request.headers.get("signature") || request.headers.get("hash");
  }

  const headers: Record<string, any> = {};
  request.headers.forEach((val, key) => {
    headers[key] = val;
  });

  const result = await processGatewayWebhook(provider, rawBody, signature, headers);

  if (!result.success && result.statusCode === 400) {
    return NextResponse.json({ success: false, error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    success: result.success,
    duplicate: result.duplicate,
  });
}
