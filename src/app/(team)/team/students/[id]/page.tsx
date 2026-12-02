import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getStudentCompleteProfile } from "@/lib/student/profile";
import { StudentProfileHeaderActions } from "@/components/team-portal/StudentProfileHeaderActions";

export const metadata: Metadata = {
  title: "Student Profile — Atomic Pathshala",
};

function fmtDur(totalSec: number): string {
  if (!totalSec || totalSec <= 0) return "0m";
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${totalSec}s`;
}

function fmtISTDateTime(d: Date | string | null): string {
  if (!d) return "Never";
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function fmtISTTime(d: Date | string): string {
  return new Date(d).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function CompactMetric({
  label,
  value,
  sub,
  accent = "text-slate-900 dark:text-white",
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: string;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate">{label}</p>
      <p className={`text-base font-extrabold mt-0.5 tabular-nums ${accent}`}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500 truncate">{sub}</p>}
    </div>
  );
}

export default async function StudentProfilePage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const canAccess =
    (await hasPermission(session.user.id, PERMISSIONS.STUDENT_READ_ANY)) ||
    (await hasPermission(session.user.id, PERMISSIONS.USER_READ));
  if (!canAccess) redirect("/team/students");

  const profile = await getStudentCompleteProfile(params.id);
  if (!profile) notFound();

  const { student, portalActivity, watchHistory, practiceBreakdown } = profile;

  return (
    <div className="max-w-6xl mx-auto space-y-4 pb-12">
      {/* Compact Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <Link href="/team/students" className="font-semibold hover:text-slate-600">
              ← Students
            </Link>
            <span>·</span>
            <span>Joined {new Date(student.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-0.5">
            <h1 className="text-lg font-black text-slate-900 dark:text-white truncate">
              {student.name || "Unnamed Student"}
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              {student.studentIdCode}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
              {student.class} · {student.targetExam}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                profile.subscription?.isActive
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {profile.subscription?.isActive ? `Active (${profile.subscription.plan})` : "No Active Plan"}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
            {student.email || "No email"} · {student.phone || "No phone"} · Last login:{" "}
            <span className="font-semibold text-slate-700 dark:text-slate-300">{fmtISTDateTime(student.lastLoginAt)}</span>
            {" · "}Last active:{" "}
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">{fmtISTDateTime(student.lastActiveAt)}</span>
          </p>
        </div>
        <StudentProfileHeaderActions student={student} />
      </div>

      {/* Compact 6-Metric Summary Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <CompactMetric
          label="Portal Time"
          value={fmtDur(portalActivity.totalPortalTimeSec)}
          sub={`${portalActivity.loginHistory.length} active days`}
        />
        <CompactMetric
          label="Lecture Watch"
          value={fmtDur(watchHistory.totalWatchSec)}
          sub={`Rec ${fmtDur(watchHistory.recordedWatchSec)} · Live ${fmtDur(watchHistory.liveWatchSec)}`}
          accent="text-indigo-700 dark:text-indigo-400"
        />
        <CompactMetric
          label="Doubts Asked"
          value={`${profile.doubts.totalAsked}`}
          sub={`${profile.doubts.resolved} resolved · ${profile.doubts.open} open`}
        />
        <CompactMetric
          label="Practice Solved"
          value={`${practiceBreakdown.totalSolved}`}
          sub={`Guru ${practiceBreakdown.atomicGuruTotal} · Gen ${practiceBreakdown.generalTotal}`}
          accent="text-emerald-700 dark:text-emerald-400"
        />
        <CompactMetric
          label="Tests"
          value={profile.tests.insufficient ? "0" : `${profile.tests.totalAttempts} runs`}
          sub={
            profile.tests.averageAccuracy !== null
              ? `Avg ${profile.tests.averageAccuracy.toFixed(1)}% acc`
              : "No tests yet"
          }
        />
        <CompactMetric
          label="Attendance & Rank"
          value={
            profile.attendance.attendancePercentage !== null
              ? `${profile.attendance.attendancePercentage}%`
              : "—"
          }
          sub={
            profile.rank.insufficient
              ? "Rank: Insufficient data"
              : `Rank #${profile.rank.batchRank}/${profile.rank.batchSize}`
          }
        />
      </section>

      {/* Practice Breakdown Pill Bar */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="font-bold text-slate-700 dark:text-slate-200">Practice Questions Breakdown</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-violet-50 text-violet-800 border border-violet-200 font-semibold">
            Atomic Guru: {practiceBreakdown.atomicGuruTotal}{" "}
            <span className="text-[10px] font-normal text-violet-600">
              ({practiceBreakdown.atomicGuruChatQuestions} AI chat · {practiceBreakdown.atomicGuruQuizQuestions} quiz)
            </span>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200 font-semibold">
            General Practice: {practiceBreakdown.generalTotal}{" "}
            <span className="text-[10px] font-normal text-sky-600">
              ({practiceBreakdown.testAndDppQuestions} Tests/DPPs · {practiceBreakdown.exerciseQuestions} Exercises)
            </span>
          </span>
        </div>
      </section>

      {/* Two-Column Compact Details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Login History & Watched Lectures */}
        <div className="lg:col-span-7 space-y-4">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Login &amp; Portal Activity History
              </h2>
              <span className="text-[11px] text-slate-400">Last 14 active days (IST)</span>
            </div>
            {portalActivity.loginHistory.length === 0 ? (
              <p className="px-4 py-4 text-xs text-slate-400">No portal activity recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {portalActivity.loginHistory.map((day) => (
                  <div key={day.date} className="px-4 py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        {day.formattedDate}{" "}
                        <span className="text-[11px] font-normal text-slate-400">
                          ({fmtISTTime(day.firstSeenAt)} – {fmtISTTime(day.lastSeenAt)})
                        </span>
                      </p>
                      {day.topSections.length > 0 && (
                        <p className="text-[11px] text-slate-500 truncate">
                          Visited: {day.topSections.join(" · ")}
                        </p>
                      )}
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-300 tabular-nums shrink-0">
                      {fmtDur(day.durationSec)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Lectures Watched
              </h2>
              <span className="text-[11px] text-slate-400">
                {profile.lectures.completedCount}/{profile.lectures.assignedCount} completed
              </span>
            </div>
            {watchHistory.recentWatched.length === 0 ? (
              <p className="px-4 py-4 text-xs text-slate-400">No lecture watch history yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                {watchHistory.recentWatched.map((w) => (
                  <div key={w.id} className="px-4 py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">{w.title}</p>
                      <p className="text-[11px] text-slate-400">Last watched {fmtISTDateTime(w.lastWatchedAt)}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold tabular-nums shrink-0">
                      {fmtDur(w.watchedSec)}
                      {w.durationSec ? ` / ${fmtDur(w.durationSec)}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Batches, Academic Zones, Improvement Plan */}
        <div className="lg:col-span-5 space-y-4">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-2">
              Enrolled Batches ({profile.batches.length})
            </h2>
            {profile.batches.length === 0 ? (
              <p className="text-xs text-slate-400">Not enrolled in any batch.</p>
            ) : (
              <div className="space-y-1.5">
                {profile.batches.map((b) => (
                  <div key={b.id} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">{b.name}</span>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {new Date(b.enrolledAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 mb-1.5">Strong Zones</h3>
              {profile.strongZones.length === 0 ? (
                <p className="text-xs text-slate-400">Insufficient Data</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {profile.strongZones.slice(0, 6).map((z) => (
                    <span
                      key={`${z.subject}-${z.chapter}`}
                      className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-semibold"
                    >
                      {z.chapter} ({z.accuracy.toFixed(0)}%)
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-rose-600 mb-1.5">Weak Zones</h3>
              {profile.weakZones.length === 0 ? (
                <p className="text-xs text-slate-400">Insufficient Data</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {profile.weakZones.slice(0, 6).map((z) => (
                    <span
                      key={`${z.subject}-${z.chapter}`}
                      className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 text-[11px] font-semibold"
                    >
                      {z.chapter} ({z.accuracy.toFixed(0)}%)
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-2">
              Improvement Plan
            </h2>
            {profile.improvementPlan.length === 0 ? (
              <p className="text-xs text-slate-400">No specific weak areas identified yet.</p>
            ) : (
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc list-inside">
                {profile.improvementPlan.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
