import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { verifyAndActivateBatchOrder } from "@/server/services/batch-order-service";
import { verifyPaymentSchema } from "@/lib/validation/subscription";
import { checkRateLimit, rateLimitResponse } from "@/lib/security/rate-limit";
import { z } from "zod";

const cashfreeVerifySchema = z.object({
  provider: z.literal("CASHFREE"),
  gatewayOrderId: z.string().min(1).max(100),
  gatewayPaymentId: z.string().optional(),
});

/**
 * Called by the client right after the Checkout widget (Cashfree or Razorpay)
 * finishes or redirects back. Always verifies payment status/signature
 * server-side with the gateway — never trusts client-supplied success alone.
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const rl = await checkRateLimit(request, "AUTH");
    if (!rl.success) return rateLimitResponse(rl);

    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);

    const student = await prisma.student.findUnique({ where: { userId: session.user.id } });
    if (!student) return apiError("No student record for this account", 404);

    const body = await request.json();
    const isFreeClaim =
      body.razorpay_payment_id === "FREE_CLAIM" ||
      body.razorpay_signature === "FREE" ||
      (typeof body.razorpay_order_id === "string" && body.razorpay_order_id.startsWith("FREE_")) ||
      (typeof body.gatewayOrderId === "string" && body.gatewayOrderId.startsWith("FREE_"));

    let payload: any;
    if (isFreeClaim) {
      payload = {
        provider: "FREE",
        gatewayOrderId: body.gatewayOrderId || body.razorpay_order_id || body.orderId || "",
        gatewayPaymentId: body.gatewayPaymentId || body.razorpay_payment_id || "FREE_CLAIM",
        gatewaySignature: body.gatewaySignature || body.razorpay_signature || "FREE",
      };
    } else if (body?.provider === "CASHFREE" || (typeof body?.gatewayOrderId === "string" && !body?.razorpay_signature)) {
      const parsed = cashfreeVerifySchema.parse({
        provider: "CASHFREE",
        gatewayOrderId: body.gatewayOrderId || body.orderId,
        gatewayPaymentId: body.gatewayPaymentId,
      });
      payload = parsed;
    } else {
      const rp = verifyPaymentSchema.parse(body);
      payload = { ...rp, provider: "RAZORPAY" };
    }

    const { order, alreadyProcessed } = await verifyAndActivateBatchOrder(student.id, payload);

    if (order.batchId !== params.id) {
      return apiError("This order does not match the requested batch.", 400);
    }

    return apiSuccess({ status: order.status, alreadyProcessed, amount: order.amount });
  } catch (error) {
    return handleApiError(error);
  }
}
