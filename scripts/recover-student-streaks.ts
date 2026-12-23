import { PrismaClient, type Prisma } from "@prisma/client";
import fs from "fs";
import path from "path";

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvFile(path.resolve(process.cwd(), ".env"));
loadEnvFile(path.resolve(process.cwd(), ".env.local"));

function buildDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.hostname.endsWith(".pooler.supabase.com")) {
      url.port = "6543";
      url.searchParams.set("pgbouncer", "true");
    }
    url.searchParams.set("connection_limit", "3");
    return url.toString();
  } catch {
    return raw;
  }
}

const dbUrl = buildDatabaseUrl();
const prisma = new PrismaClient(dbUrl ? { datasources: { db: { url: dbUrl } } } : undefined);

const ATTENDANCE_TIMEZONE = "Asia/Kolkata";

function toISTDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ATTENDANCE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dayNumberFromDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function computeStreaks(sortedAscKeys: string[], todayIST: string) {
  if (sortedAscKeys.length === 0) {
    return { currentStreak: 0, longestStreak: 0, lastAttendanceDate: null as string | null, streakStartDate: null as string | null };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < sortedAscKeys.length; i++) {
    const diff = dayNumberFromDateKey(sortedAscKeys[i]) - dayNumberFromDateKey(sortedAscKeys[i - 1]);
    if (diff === 1) {
      run++;
      if (run > longest) longest = run;
    } else if (diff > 1) {
      run = 1;
    }
  }

  const lastKey = sortedAscKeys[sortedAscKeys.length - 1];
  const todayNum = dayNumberFromDateKey(todayIST);
  const lastNum = dayNumberFromDateKey(lastKey);

  let current = 0;
  let streakStartDate: string | null = null;
  if (todayNum - lastNum <= 1) {
    current = 1;
    streakStartDate = lastKey;
    for (let i = sortedAscKeys.length - 2; i >= 0; i--) {
      const diff = dayNumberFromDateKey(sortedAscKeys[i + 1]) - dayNumberFromDateKey(sortedAscKeys[i]);
      if (diff === 1) {
        current++;
        streakStartDate = sortedAscKeys[i];
      } else {
        break;
      }
    }
  }

  return { currentStreak: current, longestStreak: longest, lastAttendanceDate: lastKey, streakStartDate };
}

interface DayEvidence {
  firstAt: Date;
  lastAt: Date;
  sources: Set<string>;
  hasLearning: boolean;
  sessionCount: number;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const now = new Date();
  const todayIST = toISTDateKey(now);

  console.log(`\n=== HISTORICAL STREAK RECOVERY (${dryRun ? "DRY RUN" : "APPLY"}) ===`);
  console.log(`Timestamp: ${now.toISOString()} | IST Date: ${todayIST}\n`);

  const students = await prisma.student.findMany({
    select: {
      id: true,
      userId: true,
      studentIdCode: true,
      currentStreakDays: true,
      longestStreakDays: true,
      lastActivityDate: true,
      lastAttendanceDate: true,
      totalPresentDays: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const userIdToStudentId = new Map<string, string>();
  for (const s of students) userIdToStudentId.set(s.userId, s.id);

  const evidenceByStudent = new Map<string, Map<string, DayEvidence>>();

  const add = (studentId: string | undefined, dt: Date | null | undefined, source: string, isLearning: boolean, isSession = false) => {
    if (!studentId || !dt) return;
    const key = toISTDateKey(dt);
    if (!evidenceByStudent.has(studentId)) evidenceByStudent.set(studentId, new Map());
    const dayMap = evidenceByStudent.get(studentId)!;
    let ev = dayMap.get(key);
    if (!ev) {
      ev = { firstAt: dt, lastAt: dt, sources: new Set(), hasLearning: isLearning, sessionCount: isSession ? 1 : 0 };
      dayMap.set(key, ev);
    } else {
      if (dt < ev.firstAt) ev.firstAt = dt;
      if (dt > ev.lastAt) ev.lastAt = dt;
      if (isLearning) ev.hasLearning = true;
      if (isSession) ev.sessionCount++;
    }
    ev.sources.add(source);
  };

  // Gather all verified historical evidence
  const logins = await prisma.loginEvent.findMany({
    where: { loginStatus: "SUCCESS", userId: { not: null } },
    select: { userId: true, loginAt: true },
  });
  for (const l of logins) if (l.userId) add(userIdToStudentId.get(l.userId), l.loginAt, "LOGIN", false, true);

  const sessions = await prisma.userSession.findMany({
    select: { userId: true, startedAt: true, lastActiveAt: true },
  });
  for (const sess of sessions) {
    const sid = userIdToStudentId.get(sess.userId);
    add(sid, sess.startedAt, "SESSION", false, true);
    add(sid, sess.lastActiveAt, "SESSION", false, false);
  }

  const attempts = await prisma.attempt.findMany({
    select: { studentId: true, startedAt: true, submittedAt: true, status: true },
  });
  for (const a of attempts) {
    add(a.studentId, a.startedAt, `ATTEMPT_${a.status}`, true);
    if (a.submittedAt) add(a.studentId, a.submittedAt, "ATTEMPT_SUBMITTED", true);
  }

  const liveAtts = await prisma.liveClassAttendance.findMany({
    select: { studentId: true, joinedAt: true, lastSeenAt: true },
  });
  for (const la of liveAtts) {
    add(la.studentId, la.joinedAt, "LIVE_CLASS", true);
    add(la.studentId, la.lastSeenAt, "LIVE_CLASS", true);
  }

  const classAtts = await prisma.classroomAttendance.findMany({
    select: { studentId: true, joinedAt: true },
  });
  for (const ca of classAtts) add(ca.studentId, ca.joinedAt, "CLASSROOM", true);

  const lecProgs = await prisma.lectureProgress.findMany({
    select: { studentId: true, completedAt: true },
  });
  for (const lp of lecProgs) add(lp.studentId, lp.completedAt, "LECTURE_COMPLETE", true);

  const watches = await prisma.videoWatch.findMany({
    select: { studentId: true, firstWatchedAt: true, lastWatchedAt: true, watchedSec: true },
  });
  for (const w of watches) {
    if (w.watchedSec > 0) {
      add(w.studentId, w.firstWatchedAt, "VIDEO_WATCH", true);
      add(w.studentId, w.lastWatchedAt, "VIDEO_WATCH", true);
    }
  }

  const quizzes = await prisma.quizAttempt.findMany({
    select: { userId: true, createdAt: true },
  });
  for (const q of quizzes) add(userIdToStudentId.get(q.userId), q.createdAt, "QUIZ_ATTEMPT", true);

  const ncertProgs = await prisma.ncertStudentPageProgress.findMany({
    select: { studentId: true, startedAt: true, completedAt: true },
  });
  for (const np of ncertProgs) {
    add(np.studentId, np.startedAt, "NCERT_PRACTICE", true);
    add(np.studentId, np.completedAt, "NCERT_PRACTICE", true);
  }

  const doubts = await prisma.doubt.findMany({
    select: { studentId: true, createdAt: true },
  });
  for (const d of doubts) add(d.studentId, d.createdAt, "DOUBT", true);

  const xpTxs = await prisma.xPTransaction.findMany({
    where: { status: "SUCCESSFUL", reason: { notIn: ["MANUAL_ADJUSTMENT", "REWARD_REDEMPTION"] } },
    select: { studentId: true, createdAt: true, activity: true },
  });
  for (const tx of xpTxs) add(tx.studentId, tx.createdAt, `XP_${tx.activity}`, tx.activity !== "DAILY_LOGIN");

  const reportRows: any[] = [];
  let attendanceCreatedCount = 0;
  let studentsUpdatedCount = 0;
  let brokenCurrentRecovered = 0;
  let brokenLongestRecovered = 0;

  for (const student of students) {
    const dayMap = evidenceByStudent.get(student.id);
    const evidenceDates = dayMap ? Array.from(dayMap.keys()).sort() : [];

    // Also include any already-existing PRESENT StudentAttendance rows
    const existingAtts = await prisma.studentAttendance.findMany({
      where: { studentId: student.id },
      select: { attendanceDate: true, status: true, hasLearningActivity: true },
    });
    const existingAttMap = new Map(existingAtts.map((a) => [a.attendanceDate, a]));

    const missingDates = evidenceDates.filter((d) => !existingAttMap.has(d));

    const allPresentDatesSet = new Set<string>();
    for (const a of existingAtts) {
      if (a.status === "PRESENT") allPresentDatesSet.add(a.attendanceDate);
    }
    for (const d of missingDates) allPresentDatesSet.add(d);

    const allPresentSorted = Array.from(allPresentDatesSet).sort();
    const computed = computeStreaks(allPresentSorted, todayIST);
    const nextLongest = Math.max(student.longestStreakDays, computed.longestStreak);

    const totalActiveDays =
      existingAtts.filter((a) => a.status === "PRESENT" && a.hasLearningActivity).length +
      missingDates.filter((d) => dayMap?.get(d)?.hasLearning).length;

    const currentImproved = computed.currentStreak > student.currentStreakDays;
    const longestImproved = nextLongest > student.longestStreakDays;
    const needsStudentUpdate =
      missingDates.length > 0 ||
      student.currentStreakDays !== computed.currentStreak ||
      student.longestStreakDays !== nextLongest ||
      student.lastAttendanceDate !== computed.lastAttendanceDate ||
      student.totalPresentDays !== allPresentSorted.length;

    if (currentImproved) brokenCurrentRecovered++;
    if (longestImproved) brokenLongestRecovered++;

    if (missingDates.length > 0 || currentImproved || longestImproved) {
      reportRows.push({
        studentId: student.id,
        studentIdCode: student.studentIdCode,
        prevCurrent: student.currentStreakDays,
        newCurrent: computed.currentStreak,
        prevLongest: student.longestStreakDays,
        newLongest: nextLongest,
        missingAttendanceDays: missingDates.length,
        totalPresentDays: allPresentSorted.length,
        lastAttendanceDate: computed.lastAttendanceDate,
      });
    }

    if (!dryRun && needsStudentUpdate) {
      await prisma.$transaction(async (tx) => {
        if (missingDates.length > 0) {
          await tx.studentAttendance.createMany({
            data: missingDates.map((d) => {
              const ev = dayMap!.get(d)!;
              return {
                studentId: student.id,
                attendanceDate: d,
                status: "PRESENT",
                source: "HISTORICAL_RECOVERY",
                firstAppOpenAt: ev.firstAt,
                lastActivityAt: ev.lastAt,
                sessionCount: Math.max(1, ev.sessionCount),
                activityCount: ev.sources.size,
                hasLearningActivity: ev.hasLearning,
              };
            }),
            skipDuplicates: true,
          });
          attendanceCreatedCount += missingDates.length;
        }

        await tx.student.update({
          where: { id: student.id },
          data: {
            currentStreakDays: computed.currentStreak,
            longestStreakDays: nextLongest,
            lastAttendanceDate: computed.lastAttendanceDate,
            lastActivityDate: computed.lastAttendanceDate
              ? new Date(`${computed.lastAttendanceDate}T00:00:00.000Z`)
              : null,
            streakStartDate: computed.streakStartDate,
            totalPresentDays: allPresentSorted.length,
            totalActiveDays,
            lastStreakRecalculatedAt: now,
          },
        });

        await tx.userProfile
          .updateMany({
            where: { userId: student.userId },
            data: {
              currentStreak: computed.currentStreak,
              longestStreak: nextLongest,
              lastActiveDate: computed.lastAttendanceDate
                ? new Date(`${computed.lastAttendanceDate}T00:00:00.000Z`)
                : null,
            },
          })
          .catch(() => {});

        if (currentImproved || longestImproved) {
          await tx.attendanceCorrectionAudit.create({
            data: {
              studentId: student.id,
              attendanceDate: computed.lastAttendanceDate || todayIST,
              previousStatus: null,
              newStatus: "PRESENT",
              actorType: "SYSTEM_RECOVERY",
              reason: `Automated historical streak recovery from ${missingDates.length} verified activity days`,
              previousStreak: student.currentStreakDays,
              newStreak: computed.currentStreak,
              evidenceSummary: {
                missingDatesCount: missingDates.length,
                prevCurrent: student.currentStreakDays,
                newCurrent: computed.currentStreak,
                prevLongest: student.longestStreakDays,
                newLongest: nextLongest,
                sampleDates: missingDates.slice(-10),
              } as Prisma.InputJsonValue,
            },
          });
        }
      });
      studentsUpdatedCount++;
    }
  }

  console.log("=== RECOVERY SUMMARY ===");
  console.log({
    dryRun,
    totalStudentsAudited: students.length,
    brokenCurrentStreaksFound: brokenCurrentRecovered,
    brokenLongestStreaksFound: brokenLongestRecovered,
    studentsWithChanges: reportRows.length,
    studentsUpdatedInDb: studentsUpdatedCount,
    attendanceRowsCreated: attendanceCreatedCount,
  });

  if (reportRows.length > 0) {
    console.log("\n=== STUDENT-WISE RECOVERY REPORT ===");
    console.table(reportRows);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
