import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { toISTDateKey } from "@/lib/attendance/streak-engine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.STUDENT_READ_ANY);

    const searchParams = req.nextUrl.searchParams;
    const search = searchParams.get("search")?.trim() || "";
    const date = searchParams.get("date")?.trim() || toISTDateKey(new Date());
    const statusFilter = searchParams.get("status")?.trim() || "ALL"; // ALL | PRESENT | ABSENT | BROKEN_STREAK
    const sort = searchParams.get("sort")?.trim() || "streak"; // streak | recent | inactive
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get("limit") || "20", 10)));
    const skip = (page - 1) * limit;

    const todayIST = toISTDateKey(new Date());

    const [
      totalStudents,
      presentToday,
      activeStudentsToday,
      studentsWithActiveStreaks,
      totalAttendanceRecords,
    ] = await Promise.all([
      prisma.student.count(),
      prisma.studentAttendance.count({
        where: { attendanceDate: date, status: "PRESENT" },
      }),
      prisma.studentAttendance.count({
        where: { attendanceDate: date, status: "PRESENT", hasLearningActivity: true },
      }),
      prisma.student.count({
        where: { currentStreakDays: { gt: 0 } },
      }),
      prisma.studentAttendance.count(),
    ]);

    const studentsWithBrokenStreaks = await prisma.student.count({
      where: {
        currentStreakDays: 0,
        longestStreakDays: { gt: 0 },
      },
    });

    const where: any = {};
    if (search) {
      where.OR = [
        { id: { contains: search, mode: "insensitive" } },
        { studentIdCode: { contains: search, mode: "insensitive" } },
        { enrollmentNumber: { contains: search, mode: "insensitive" } },
        { user: { name: { contains: search, mode: "insensitive" } } },
        { user: { email: { contains: search, mode: "insensitive" } } },
      ];
    }

    if (statusFilter === "PRESENT") {
      where.attendances = { some: { attendanceDate: date, status: "PRESENT" } };
    } else if (statusFilter === "ABSENT") {
      where.attendances = { none: { attendanceDate: date, status: "PRESENT" } };
    } else if (statusFilter === "BROKEN_STREAK") {
      where.currentStreakDays = 0;
      where.longestStreakDays = { gt: 0 };
    }

    // Ordering: default by streak, or by exact last login (most-recent first,
    // or least-recent first to surface students who have gone quiet). Students
    // who never logged in sort last either way.
    const orderBy: any =
      sort === "recent"
        ? [{ user: { lastLoginAt: { sort: "desc", nulls: "last" } } }, { currentStreakDays: "desc" }]
        : sort === "inactive"
          ? [{ user: { lastLoginAt: { sort: "asc", nulls: "last" } } }, { currentStreakDays: "desc" }]
          : [{ currentStreakDays: "desc" }, { longestStreakDays: "desc" }, { createdAt: "desc" }];

    const [filteredTotal, students] = await Promise.all([
      prisma.student.count({ where }),
      prisma.student.findMany({
        where,
        skip,
        take: limit,
        orderBy,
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
          user: {
            select: {
              name: true,
              email: true,
              lastLoginAt: true,
              lastActiveAt: true,
            },
          },
          attendances: {
            where: { attendanceDate: date },
            take: 1,
            select: {
              status: true,
              source: true,
              firstAppOpenAt: true,
              lastActivityAt: true,
              sessionCount: true,
              hasLearningActivity: true,
              activityCount: true,
            },
          },
        },
      }),
    ]);

    return apiSuccess({
      todayIST,
      selectedDate: date,
      overview: {
        totalRegisteredStudents: totalStudents,
        presentToday,
        absentToday: Math.max(0, totalStudents - presentToday),
        activeStudentsToday,
        studentsWithBrokenStreaks,
        studentsWithActiveStreaks,
        totalAttendanceRecords,
      },
      pagination: {
        page,
        limit,
        total: filteredTotal,
        totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
      },
      students: students.map((s) => {
        const dayAtt = s.attendances[0] ?? null;
        return {
          id: s.id,
          studentIdCode: s.studentIdCode,
          enrollmentNumber: s.enrollmentNumber,
          name: s.user.name,
          email: s.user.email,
          targetExam: s.targetExam,
          currentStreakDays: s.currentStreakDays,
          longestStreakDays: s.longestStreakDays,
          totalPresentDays: s.totalPresentDays,
          totalActiveDays: s.totalActiveDays,
          lastAttendanceDate: s.lastAttendanceDate,
          lastLoginAt: s.user.lastLoginAt?.toISOString() ?? null,
          lastActiveAt: s.user.lastActiveAt?.toISOString() ?? null,
          dateStatus: dayAtt?.status ?? "ABSENT",
          dateHasLearningActivity: dayAtt?.hasLearningActivity ?? false,
          dateActivityCount: dayAtt?.activityCount ?? 0,
          dateSessionCount: dayAtt?.sessionCount ?? 0,
          dateLastActivityAt: dayAtt?.lastActivityAt?.toISOString() ?? null,
        };
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
