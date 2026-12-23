import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireTeamSession } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { toISTDateKey } from "@/lib/attendance/streak-engine";
import { AdminAttendanceDashboard } from "@/components/team-portal/AdminAttendanceDashboard";

export const metadata: Metadata = {
  title: "Student Attendance — Admin Portal",
};

export const dynamic = "force-dynamic";

export default async function TeamAttendancePage() {
  const { user, permissions } = await requireTeamSession();
  const isSuper = user.role?.name === "ADMIN" || user.role?.name === "FOUNDER";
  if (!isSuper && !permissions.has(PERMISSIONS.STUDENT_READ_ANY)) {
    redirect("/team");
  }
  const todayIST = toISTDateKey(new Date());
  return <AdminAttendanceDashboard initialTodayIST={todayIST} />;
}
