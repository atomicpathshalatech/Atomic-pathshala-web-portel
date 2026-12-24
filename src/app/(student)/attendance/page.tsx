import type { Metadata } from "next";
import { requireStudentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { recordAppOpenAttendance, toISTDateKey } from "@/lib/attendance/streak-engine";
import { getStudentDailyReport } from "@/lib/attendance/daily-report";
import { AttendanceDashboardClient } from "@/components/student/AttendanceDashboardClient";

export const metadata: Metadata = {
  title: "My Attendance — Atomic Pathshala",
};

export const dynamic = "force-dynamic";

export default async function StudentAttendancePage() {
  const { student: initialStudent } = await requireStudentSession();
  const todayIST = toISTDateKey(new Date());
  const month = todayIST.slice(0, 7);

  if (initialStudent.lastAttendanceDate !== todayIST) {
    await recordAppOpenAttendance({ studentId: initialStudent.id }).catch(() => {});
  }

  const student =
    (await prisma.student.findUnique({
      where: { id: initialStudent.id },
      select: {
        id: true,
        currentStreakDays: true,
        longestStreakDays: true,
        totalPresentDays: true,
        totalActiveDays: true,
        lastAttendanceDate: true,
        streakStartDate: true,
      },
    })) ?? initialStudent;

  const [monthRows, dailyReport] = await Promise.all([
    prisma.studentAttendance.findMany({
      where: {
        studentId: student.id,
        attendanceDate: { gte: `${month}-01`, lte: `${month}-31` },
      },
      orderBy: { attendanceDate: "asc" },
    }),
    getStudentDailyReport(student.id, todayIST),
  ]);

  const attMap = new Map(monthRows.map((r) => [r.attendanceDate, r]));
  const [year = 2026, mon = 1] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();

  const calendar = Array.from({ length: daysInMonth }, (_, idx) => {
    const day = idx + 1;
    const dateKey = `${month}-${String(day).padStart(2, "0")}`;
    const isFuture = dateKey > todayIST;
    const rec = attMap.get(dateKey);
    return {
      date: dateKey,
      day,
      status: (isFuture ? "FUTURE" : rec?.status ?? "ABSENT") as
        | "PRESENT"
        | "ABSENT"
        | "EXCUSED"
        | "FUTURE",
      isToday: dateKey === todayIST,
      hasLearningActivity: Boolean(rec?.hasLearningActivity),
      activityCount: rec?.activityCount ?? 0,
      source: rec?.source ?? null,
    };
  });

  const eligibleDays = calendar.filter((d) => d.status !== "FUTURE").length;
  const monthPresent = calendar.filter((d) => d.status === "PRESENT").length;

  return (
    <AttendanceDashboardClient
      initialData={{
        todayIST,
        month,
        selectedDate: todayIST,
        overview: {
          currentStreak: student.currentStreakDays,
          longestStreak: student.longestStreakDays,
          totalAttendanceDays: student.totalPresentDays,
          totalActiveDays: student.totalActiveDays,
          currentMonthAttendance: monthPresent,
          currentMonthEligibleDays: eligibleDays,
          attendancePercentage: eligibleDays > 0 ? Math.round((monthPresent / eligibleDays) * 100) : 0,
          lastActiveDate: student.lastAttendanceDate,
          streakStartDate: student.streakStartDate,
        },
        calendar,
        dailyReport,
      }}
    />
  );
}
