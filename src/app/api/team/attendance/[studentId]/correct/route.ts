import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { applyAdminAttendanceCorrection } from "@/lib/attendance/streak-engine";

export const dynamic = "force-dynamic";

const correctionSchema = z.object({
  attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  newStatus: z.enum(["PRESENT", "ABSENT", "EXCUSED"]),
  reason: z.string().trim().min(3, "Correction reason is required").max(500),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { studentId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.STUDENT_READ_ANY);
    const body = correctionSchema.parse(await req.json());

    const result = await applyAdminAttendanceCorrection({
      studentId: params.studentId,
      attendanceDate: body.attendanceDate,
      newStatus: body.newStatus,
      adminId: session.user.id,
      reason: body.reason,
    });

    return apiSuccess({
      corrected: true,
      audit: result.audit,
      streak: result.streak,
    });
  } catch (error: any) {
    if (error?.message === "Student not found") {
      return apiError("Student not found", 404);
    }
    return handleApiError(error);
  }
}
