import { requireStudentSession } from "@/lib/auth/session";
import { StudentShell } from "@/components/student/StudentShell";
import { StudentLocationCapture } from "@/components/student/StudentLocationCapture";
import { MiniPlayerProvider } from "@/components/video-player/MiniPlayerContext";
import { recordAppOpenAttendance, toISTDateKey } from "@/lib/attendance/streak-engine";

export default async function StudentPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { session, student, teamPreview } = await requireStudentSession();

  // Subscription status now rides along on the cached student lookup in
  // requireStudentSession() — no separate query here.
  const hasActiveSubscription = student?.subscription?.status === "ACTIVE";

  // Fallback safe values for admin/teacher preview or newly registered users
  const studentName = student?.user?.name || session.user.name || "Student";
  const studentIdCode = student?.studentIdCode || "AP-STUDENT";
  const targetExam = student?.targetExam || "NEET";

  let currentStreakDays = student?.currentStreakDays ?? 0;
  const todayIST = toISTDateKey(new Date());
  if (student && student.lastAttendanceDate !== todayIST) {
    try {
      const res = await recordAppOpenAttendance({ studentId: student.id });
      currentStreakDays = res.streak.currentStreak;
    } catch (err) {
      console.error("[student_layout_attendance_error]", err);
    }
  }

  return (
    <MiniPlayerProvider>
      <StudentShell
        studentName={studentName}
        studentIdCode={studentIdCode}
        targetExam={targetExam}
        currentStreakDays={currentStreakDays}
        hasActiveSubscription={hasActiveSubscription}
        teamPreview={teamPreview}
      >
        {children}
      </StudentShell>
      {!teamPreview && student && <StudentLocationCapture />}
    </MiniPlayerProvider>
  );
}
