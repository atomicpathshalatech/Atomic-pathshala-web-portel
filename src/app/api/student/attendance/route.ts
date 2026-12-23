import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { UnauthorizedError } from "@/lib/rbac/guard";
import { toISTDateKey } from "@/lib/attendance/streak-engine";
import { getStudentDailyReport } from "@/lib/attendance/daily-report";

export const dynamic = "force-dynamic";

function isValidMonth(m: string | null): m is string {
  return Boolean(m && /^\d{4}-\d{2}$/.test(m));
}

function isValidDate(d: string | null): d is string {
  return Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d));
}

function buildMonthCalendar(
  month: string,
  todayIST: string,
  attendanceMap: Map<
    string,
    {
      status: string;
      source: string;
      hasLearningActivity: boolean;
      activityCount: number;
      firstAppOpenAt: Date | null;
      lastActivityAt: Date | null;
      sessionCount: number;
      totalActiveSeconds: number;
    }
  >
) {
  const [year = 2026, mon = 1] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const days: Array<{
    date: string;
    day: number;
    status: "PRESENT" | "ABSENT" | "EXCUSED" | "FUTURE";
    isToday: boolean;
    hasLearningActivity: boolean;
    activityCount: number;
    source: string | null;
  }> = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${month}-${String(day).padStart(2, "0")}`;
    const isFuture = dateKey > todayIST;
    const isToday = dateKey === todayIST;
    const rec = attendanceMap.get(dateKey);

    let status: "PRESENT" | "ABSENT" | "EXCUSED" | "FUTURE" = "ABSENT";
    if (isFuture) {
      status = "FUTURE";
    } else if (rec) {
      status = rec.status as "PRESENT" | "ABSENT" | "EXCUSED";
    }

    days.push({
      date: dateKey,
      day,
      status,
      isToday,
      hasLearningActivity: Boolean(rec?.hasLearningActivity),
      activityCount: rec?.activityCount ?? 0,
      source: rec?.source ?? null,
    });
  }

  return days;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const student = await prisma.student.findUnique({
      where: { userId: session.user.id },
      select: {
        id: true,
        currentStreakDays: true,
        longestStreakDays: true,
        totalPresentDays: true,
        totalActiveDays: true,
        lastAttendanceDate: true,
        streakStartDate: true,
      },
    });
    if (!student) return apiError("Student profile not found.", 404);

    const todayIST = toISTDateKey(new Date());
    const { searchParams } = new URL(request.url);
    const monthParam = searchParams.get("month");
    const dateParam = searchParams.get("date");

    const month = isValidMonth(monthParam) ? monthParam : todayIST.slice(0, 7);
    const selectedDate = isValidDate(dateParam) ? dateParam : todayIST;

    const monthStart = `${month}-01`;
    const monthEnd = `${month}-31`;

    const [monthRows, dailyReport] = await Promise.all([
      prisma.studentAttendance.findMany({
        where: {
          studentId: student.id,
          attendanceDate: { gte: monthStart, lte: monthEnd },
        },
        orderBy: { attendanceDate: "asc" },
      }),
      getStudentDailyReport(student.id, selectedDate),
    ]);

    const attMap = new Map(monthRows.map((r) => [r.attendanceDate, r]));
    const calendar = buildMonthCalendar(month, todayIST, attMap);

    const eligibleDaysInMonth = calendar.filter((d) => d.status !== "FUTURE").length;
    const monthPresentDays = calendar.filter((d) => d.status === "PRESENT").length;
    const monthAttendancePercent =
      eligibleDaysInMonth > 0 ? Math.round((monthPresentDays / eligibleDaysInMonth) * 100) : 0;

    return apiSuccess({
      todayIST,
      month,
      selectedDate,
      overview: {
        currentStreak: student.currentStreakDays,
        longestStreak: student.longestStreakDays,
        totalAttendanceDays: student.totalPresentDays,
        totalActiveDays: student.totalActiveDays,
        currentMonthAttendance: monthPresentDays,
        currentMonthEligibleDays: eligibleDaysInMonth,
        attendancePercentage: monthAttendancePercent,
        lastActiveDate: student.lastAttendanceDate,
        streakStartDate: student.streakStartDate,
      },
      calendar,
      dailyReport,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
