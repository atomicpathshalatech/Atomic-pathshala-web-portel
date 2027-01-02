import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { syncCashfreeOrder } from "@/server/services/commerce-order-service";

/**
 * "Did my payment go through?" — asks Cashfree from the server and activates
 * the batch if it did. Only the signed-in student's own latest order is checked.
 */
export async function POST(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    const student = await prisma.student.findUnique({ where: { userId: session.user.id }, select: { id: true } });
    if (!student) return apiError("No student record for this account", 404);

    const order = await prisma.batchOrder.findFirst({
      where: { studentId: student.id, batchId: params.id, gatewayProvider: "CASHFREE", gatewayOrderId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { id: true, amount: true },
    });
    if (!order) return apiSuccess({ status: "NONE" as const });

    const state = await syncCashfreeOrder(order.id);
    return apiSuccess({
      status: state.status,
      paymentPending: state.paymentPending,
      failureReason: state.failureReason,
      amount: order.amount,
      orderId: order.id,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
