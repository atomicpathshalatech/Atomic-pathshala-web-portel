import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { toISTDateKey } from "@/lib/attendance/streak-engine";
import { getStudentDailyReport } from "@/lib/attendance/daily-report";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { studentId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.STUDENT_READ_ANY);

    const student = await prisma.student.findUnique({
      where: { id: params.studentId },
      select: {
        id: true,
        studentIdCode: true,
        enrollmentNumber: true,
        targetExam: true,
        currentStreakDays: true,
        longestStreakDays: true,
        totalPresentDays: true,
        totalActiveDays: true,
        lastAttendanceDate: true,
        streakStartDate: true,
        user: {
          select: {
            name: true,
            email: true,
            lastLoginAt: true,
            lastActiveAt: true,
            locationConsent: {
              select: {
                consent: true,
                lastLatitude: true,
                lastLongitude: true,
                lastAccuracyM: true,
                lastCapturedAt: true,
              },
            },
          },
        },
      },
    });
    if (!student) return apiError("Student not found", 404);

    const todayIST = toISTDateKey(new Date());
    const month = req.nextUrl.searchParams.get("month") || todayIST.slice(0, 7);
    const date = req.nextUrl.searchParams.get("date") || todayIST;

    const [monthAttendances, dailyReport, corrections] = await Promise.all([
      prisma.studentAttendance.findMany({
        where: {
          studentId: student.id,
          attendanceDate: { gte: `${month}-01`, lte: `${month}-31` },
        },
        orderBy: { attendanceDate: "asc" },
      }),
      getStudentDailyReport(student.id, date),
      prisma.attendanceCorrectionAudit.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
    ]);

    return apiSuccess({
      student: {
        id: student.id,
        studentIdCode: student.studentIdCode,
        enrollmentNumber: student.enrollmentNumber,
        name: student.user.name,
        email: student.user.email,
        targetExam: student.targetExam,
        currentStreakDays: student.currentStreakDays,
        longestStreakDays: student.longestStreakDays,
        totalPresentDays: student.totalPresentDays,
        totalActiveDays: student.totalActiveDays,
        lastAttendanceDate: student.lastAttendanceDate,
        streakStartDate: student.streakStartDate,
        lastLoginAt: student.user.lastLoginAt?.toISOString() ?? null,
        lastActiveAt: student.user.lastActiveAt?.toISOString() ?? null,
        location:
          student.user.locationConsent?.consent &&
          student.user.locationConsent.lastLatitude != null &&
          student.user.locationConsent.lastLongitude != null
            ? {
                latitude: student.user.locationConsent.lastLatitude,
                longitude: student.user.locationConsent.lastLongitude,
                accuracyM: student.user.locationConsent.lastAccuracyM,
                capturedAt: student.user.locationConsent.lastCapturedAt?.toISOString() ?? null,
              }
            : null,
      },
      month,
      selectedDate: date,
      monthAttendances: monthAttendances.map((a) => ({
        date: a.attendanceDate,
        status: a.status,
        source: a.source,
        hasLearningActivity: a.hasLearningActivity,
        activityCount: a.activityCount,
        sessionCount: a.sessionCount,
      })),
      dailyReport,
      corrections: corrections.map((c) => ({
        id: c.id,
        attendanceDate: c.attendanceDate,
        previousStatus: c.previousStatus,
        newStatus: c.newStatus,
        actorType: c.actorType,
        adminId: c.adminId,
        reason: c.reason,
        previousStreak: c.previousStreak,
        newStreak: c.newStreak,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
