import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { UnauthorizedError } from "@/lib/rbac/guard";
import { extractRequestMeta } from "@/lib/security/device-session";
import { recordAppOpenAttendance } from "@/lib/attendance/streak-engine";

export const dynamic = "force-dynamic";

/**
 * POST /api/student/attendance/app-open
 * Authoritative app-open daily attendance endpoint.
 * Server generates all timestamps in Asia/Kolkata — client cannot manipulate dates.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    if (session.user.role !== "STUDENT") {
      return apiSuccess({ tracked: false, reason: "Non-student session" });
    }

    const student = await prisma.student.findUnique({
      where: { userId: session.user.id },
      select: { id: true },
    });
    if (!student) return apiError("Student profile not found.", 404);

    const body = await request.json().catch(() => ({}));
    const meta = extractRequestMeta(request.headers);
    const incrementSession = Boolean(body?.newSession);

    const result = await recordAppOpenAttendance({
      studentId: student.id,
      deviceType: meta.deviceCategory || "DESKTOP",
      incrementSession,
    });

    return apiSuccess({
      tracked: true,
      created: result.created,
      attendanceDate: result.attendance.attendanceDate,
      status: result.attendance.status,
      streak: result.streak,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
