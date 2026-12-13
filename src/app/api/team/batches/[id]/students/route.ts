import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { batchEnrollSchema } from "@/lib/validation/batch";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { notifyEnrollment } from "@/lib/email/enrollment";
import { ensureManualGrantOrder, ManualGrantInvariantError } from "@/lib/batch/manual-grant";

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    await requirePermission(session?.user?.id, PERMISSIONS.BATCH_READ);

    const enrollments = await prisma.batchEnrollment.findMany({
      where: { batchId: params.id },
      include: { student: { include: { user: true } } },
      orderBy: { enrolledAt: "desc" },
    });

    return apiSuccess({ enrollments });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.BATCH_ENROLLMENT_MANAGE);

    const batch = await prisma.batch.findUnique({ where: { id: params.id } });
    if (!batch) return apiError("Batch not found", 404);

    const input = batchEnrollSchema.parse(await request.json());

    const student = await prisma.student.findUnique({
      where: { id: input.studentId },
      include: { user: { select: { name: true, email: true } } },
    });
    if (!student) return apiError("Student not found", 404);

    const existing = await prisma.batchEnrollment.findUnique({
      where: { batchId_studentId: { batchId: params.id, studentId: input.studentId } },
    });

    if (existing) {
      if (existing.status === "ACTIVE") {
        return apiError("This student is already enrolled in this batch.", 409);
      }
      // Re-enrolling a previously dropped/completed student — reactivate the same row
      // rather than violating the (batchId, studentId) unique constraint with a new one.
      const reactivated = await prisma.batchEnrollment.update({
        where: { id: existing.id },
        data: {
          status: "ACTIVE",
          enrolledById: session.user.id,
          enrolledAt: new Date(),
          droppedAt: null,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "BATCH_STUDENT_ENROLLED",
          entityType: "Batch",
          entityId: params.id,
          metadata: { studentId: input.studentId, reactivated: true },
        },
      });

      await notifyEnrollment({
        idempotencyKey: `enrollment:${reactivated.id}:reactivated:${reactivated.enrolledAt.getTime()}`,
        kind: "BATCH",
        studentUserId: student.userId,
        studentName: student.user.name,
        studentEmail: student.user.email,
        productName: batch.name,
      });

      return apiSuccess({ enrollment: reactivated });
    }

    if (batch.capacity) {
      const activeCount = await prisma.batchEnrollment.count({
        where: { batchId: params.id, status: "ACTIVE" },
      });
      if (activeCount >= batch.capacity) {
        return apiError("This batch is at full capacity.", 409);
      }
    }

    const enrollment = await prisma.$transaction(async (tx) => {
      // Point 10 — give this manual grant a reconciled money trail (a MANUAL
      // order where listPrice === amountPaid + discountAmount), so a batch
      // handed out from the backend can never end up as access with no order.
      const grant = await ensureManualGrantOrder(tx, {
        studentId: input.studentId,
        batchId: params.id,
        grantedByUserId: session.user.id,
      });
      const enr = await tx.batchEnrollment.create({
        data: {
          batchId: params.id,
          studentId: input.studentId,
          enrolledById: session.user.id,
          orderId: grant.orderId,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "BATCH_STUDENT_ENROLLED",
          entityType: "Batch",
          entityId: params.id,
          metadata: {
            studentId: input.studentId,
            orderId: grant.orderId,
            listPrice: grant.listPrice,
            amountPaid: grant.amountPaid,
            discountAmount: grant.discountAmount,
            mintedOrder: grant.mintedOrder,
          },
        },
      });
      return enr;
    });

    await notifyEnrollment({
      idempotencyKey: `enrollment:${enrollment.id}`,
      kind: "BATCH",
      studentUserId: student.userId,
      studentName: student.user.name,
      studentEmail: student.user.email,
      productName: batch.name,
    });

    return apiSuccess({ enrollment }, 201);
  } catch (error) {
    if (error instanceof ManualGrantInvariantError) return apiError(error.message, 400);
    return handleApiError(error);
  }
}
