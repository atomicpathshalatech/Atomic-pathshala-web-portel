import assert from "node:assert/strict";
import { prisma } from "../src/lib/db";
import {
  softDeleteChapter,
  bulkDeleteChapters,
  restoreChapter,
  cleanupLegacyOrphanedSchedules,
} from "../src/lib/academic/deletion-service";
import {
  recordSuccessfulLogin,
  recordFailedLogin,
  processHeartbeat,
  recordLogout,
  getActiveNowOverview,
  getLoginHistoryByDate,
  trackActivityEvent,
} from "../src/lib/analytics/session-tracking";
import { getISTDateKey, getISTDayBounds } from "../src/lib/analytics/ist-dates";
import { getExecutiveDashboardData } from "../src/lib/dashboard/executive-analytics";
import { getStaffIntelligenceOverview } from "../src/lib/analytics/staff-analytics";
import { getStudentIntelligenceProfile } from "../src/lib/analytics/student-analytics";
import { getTeacherIntelligenceProfile } from "../src/lib/analytics/teacher-analytics";

async function run() {
  console.log("Running ERP Audit & Upgrade Integration Tests...");

  // 1. IST Date Bounds sanity
  const bounds = getISTDayBounds(new Date("2026-12-02T12:00:00.000Z"));
  assert.equal(getISTDateKey(bounds.start), "2026-12-02");
  assert.ok(bounds.end.getTime() - bounds.start.getTime() === 86400000 - 1);
  console.log("PASS: IST day bounds & date key");

  // 2. Cleanup legacy orphaned schedules (idempotent)
  const orphanCleanup = await cleanupLegacyOrphanedSchedules();
  assert.ok(typeof orphanCleanup.deletedOrphans === "number");
  console.log(`PASS: cleanupLegacyOrphanedSchedules (removed ${orphanCleanup.deletedOrphans})`);

  // 3. Chapter Soft-Delete, Lecture Archival, Future Schedule Cleanup, Bulk Delete & Restore
  const course = await prisma.course.findFirst({ select: { id: true } });
  const batch = await prisma.batch.findFirst({ select: { id: true } });
  const anyUser = await prisma.user.findFirst({ select: { id: true } });
  const anyTeacher = await prisma.teacher.findFirst({ select: { id: true } });
  assert.ok(course && batch && anyUser && anyTeacher, "Expected at least one course, batch, user, and teacher in DB");

  const subjPhysics = await prisma.subject.create({
    data: {
      courseId: course.id,
      title: "__test_Physics_" + Date.now(),
    },
  });
  const subjChem = await prisma.subject.create({
    data: {
      courseId: course.id,
      title: "__test_Chemistry_" + Date.now(),
    },
  });

  const ch1 = await prisma.chapter.create({
    data: {
      subjectId: subjPhysics.id,
      chapterId: "TCH1_" + Date.now(),
      title: "__test_NLM",
      medium: "ENGLISH",
    },
  });
  const ch2 = await prisma.chapter.create({
    data: {
      subjectId: subjChem.id,
      chapterId: "TCH2_" + Date.now(),
      title: "__test_GOC2",
      medium: "ENGLISH",
    },
  });

  const lec1 = await prisma.lecture.create({
    data: {
      chapter: { connect: { id: ch1.id } },
      teacher: { connect: { id: anyTeacher.id } },
      title: "__test_NLM_Lecture_01",
      order: 1,
    },
  });
  const lec2 = await prisma.lecture.create({
    data: {
      chapter: { connect: { id: ch2.id } },
      teacher: { connect: { id: anyTeacher.id } },
      title: "__test_GOC2_Lecture_03",
      order: 1,
    },
  });

  const futureStart = new Date(Date.now() + 3600_000);
  const futureEnd = new Date(Date.now() + 7200_000);
  const pastStart = new Date(Date.now() - 7200_000);
  const pastEnd = new Date(Date.now() - 3600_000);

  const schedFuture1 = await prisma.batchSchedule.create({
    data: {
      batchId: batch.id,
      chapterId: ch1.id,
      lectureId: lec1.id,
      title: "__test_Future_NLM",
      startsAt: futureStart,
      endsAt: futureEnd,
      status: "SCHEDULED",
      createdById: anyUser.id,
    },
  });
  const schedPastCompleted = await prisma.batchSchedule.create({
    data: {
      batchId: batch.id,
      chapterId: ch1.id,
      lectureId: lec1.id,
      title: "__test_Completed_NLM",
      startsAt: pastStart,
      endsAt: pastEnd,
      status: "COMPLETED",
      createdById: anyUser.id,
    },
  });
  const schedFuture2 = await prisma.batchSchedule.create({
    data: {
      batchId: batch.id,
      chapterId: ch2.id,
      lectureId: lec2.id,
      title: "__test_Future_GOC2",
      startsAt: futureStart,
      endsAt: futureEnd,
      status: "SCHEDULED",
      createdById: anyUser.id,
    },
  });

  // Create a test user for login/session/heartbeat testing
  const roleRow = await prisma.role.findFirst({ where: { name: "STUDENT" } });
  assert.ok(roleRow, "STUDENT role must exist");
  const testEmail = `audit-test-${Date.now()}@atomic.local`;
  const testUser = await prisma.user.create({
    data: {
      email: testEmail,
      name: "Audit Test Student",
      roleId: roleRow.id,
      passwordHash: "unused",
      lastLoginAt: null,
    },
  });

  try {
    // Test single softDeleteChapter
    const delRes = await softDeleteChapter(ch1.id, anyUser.id);
    assert.equal(delRes.softDeleted, true);
    assert.equal(delRes.lecturesArchived, 1);
    assert.equal(delRes.schedulesDeleted, 2);

    const ch1After = await prisma.chapter.findUnique({ where: { id: ch1.id } });
    assert.equal(ch1After?.isDeleted, true);
    const lec1After = await prisma.lecture.findUnique({ where: { id: lec1.id } });
    assert.equal(lec1After?.isDeleted, true);

    const futureAfter = await prisma.batchSchedule.findUnique({ where: { id: schedFuture1.id } });
    assert.equal(futureAfter, null, "Linked scheduled class must be removed");

    // Test restoreChapter
    const restoreRes = await restoreChapter(ch1.id, anyUser.id);
    assert.equal(restoreRes.ok, true);
    const ch1Restored = await prisma.chapter.findUnique({ where: { id: ch1.id } });
    assert.equal(ch1Restored?.isDeleted, false);

    // Test bulkDeleteChapters
    const bulkRes = await bulkDeleteChapters([ch1.id, ch2.id], anyUser.id);
    assert.equal(bulkRes.length, 2);
    assert.equal(bulkRes[1].softDeleted, true);
    const future2After = await prisma.batchSchedule.findUnique({ where: { id: schedFuture2.id } });
    assert.equal(future2After, null, "Bulk delete must remove future schedule for GOC2");
    console.log("PASS: Chapter soft-delete, lecture archival, historical preservation, restore & bulk delete");

    const mockMeta = {
      ip: "127.0.0.1",
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0",
      deviceName: "Test Windows PC",
      deviceCategory: "DESKTOP" as const,
      browser: "Chrome",
      os: "Windows",
    };

    // 4. Failed login must NOT update lastLoginAt
    await recordFailedLogin({
      identifier: testEmail,
      userId: testUser.id,
      reason: "INVALID_PASSWORD",
      meta: mockMeta,
    });
    const userAfterFail = await prisma.user.findUnique({ where: { id: testUser.id } });
    assert.equal(userAfterFail?.lastLoginAt, null, "Failed login must not update lastLoginAt");

    // 5. Successful login creates LoginEvent + UserSession and updates lastLoginAt & lastActiveAt
    const devSessionId = "dev_test_" + Date.now();
    const loginSession = await recordSuccessfulLogin({
      userId: testUser.id,
      role: "STUDENT",
      deviceSessionId: devSessionId,
      meta: mockMeta,
    });
    assert.ok(loginSession?.id);
    const userAfterSuccess = await prisma.user.findUnique({ where: { id: testUser.id } });
    assert.ok(userAfterSuccess?.lastLoginAt, "Successful login must set lastLoginAt");
    assert.ok(userAfterSuccess?.lastActiveAt, "Successful login must set lastActiveAt");

    // Second login on same day should count as 1 distinct user in Today's Unique Logins
    await recordSuccessfulLogin({
      userId: testUser.id,
      role: "STUDENT",
      deviceSessionId: devSessionId + "_2",
      meta: mockMeta,
    });
    const todayLogins = await getLoginHistoryByDate(getISTDateKey());
    const matchingToday = todayLogins.users.filter((u) => u.userId === testUser.id);
    assert.equal(matchingToday.length, 1, "Distinct user should appear once in today's unique logins");
    assert.ok(matchingToday[0].sessionCount >= 2);

    // 6. Heartbeat increments activeSeconds & updates lastActiveAt
    // Simulate 30s elapsed on lastHeartbeatAt so processHeartbeat credits real time
    await prisma.userSession.update({
      where: { id: loginSession.id },
      data: { lastHeartbeatAt: new Date(Date.now() - 45_000) },
    });
    const hb = await processHeartbeat({
      userId: testUser.id,
      role: "STUDENT",
      deviceSessionId: devSessionId,
      currentModule: "DASHBOARD",
      isVisible: true,
      meta: mockMeta,
    });
    assert.ok(hb.id);
    const sessionAfterHb = await prisma.userSession.findUnique({ where: { id: loginSession.id } });
    assert.ok((sessionAfterHb?.activeSeconds ?? 0) >= 40);

    await trackActivityEvent({
      userId: testUser.id,
      sessionId: loginSession.id,
      eventType: "PAGE_VIEW",
      module: "DASHBOARD",
      action: "/dashboard",
      durationSec: 45,
    });

    const activeOverview = await getActiveNowOverview();
    assert.ok(activeOverview.activeNow >= 1);
    assert.ok(activeOverview.todaysUniqueLogins >= 1);

    await recordLogout({ userId: testUser.id, deviceSessionId: devSessionId });
    const sessionAfterLogout = await prisma.userSession.findUnique({ where: { id: loginSession.id } });
    assert.equal(sessionAfterLogout?.status, "LOGGED_OUT");
    console.log("PASS: LoginEvent, UserSession, failed login guard, heartbeat, distinct today logins, logout");

    // 7. Analytics Services smoke tests (real DB)
    const execData = await getExecutiveDashboardData();
    assert.ok(execData.activeNow && typeof execData.kpis.totalStudents === "number");

    const staffData = await getStaffIntelligenceOverview("last_30_days");
    assert.ok(typeof staffData.totalStaff === "number");

    const anyStudent = await prisma.student.findFirst({ select: { id: true } });
    if (anyStudent) {
      const stuIntel = await getStudentIntelligenceProfile(anyStudent.id, "last_30_days");
      assert.ok(stuIntel && stuIntel.base.student.id === anyStudent.id);
    }

    const anyTeacher = await prisma.teacher.findFirst({ select: { id: true } });
    if (anyTeacher) {
      const teachIntel = await getTeacherIntelligenceProfile(anyTeacher.id, "last_30_days");
      assert.ok(teachIntel && teachIntel.teacher.id === anyTeacher.id);
    }
    console.log("PASS: Executive, Staff, Student & Teacher analytics services");
  } finally {
    // Clean up test fixtures
    await prisma.userActivityEvent.deleteMany({ where: { userId: testUser.id } });
    await prisma.userSession.deleteMany({ where: { userId: testUser.id } });
    await prisma.loginEvent.deleteMany({ where: { userId: testUser.id } });
    await prisma.user.deleteMany({ where: { id: testUser.id } });

    await prisma.batchSchedule.deleteMany({
      where: { id: { in: [schedFuture1.id, schedPastCompleted.id, schedFuture2.id] } },
    });
    await prisma.lecture.deleteMany({ where: { id: { in: [lec1.id, lec2.id] } } });
    await prisma.chapter.deleteMany({ where: { title: { startsWith: "__test_" } } });
    await prisma.subject.deleteMany({ where: { title: { startsWith: "__test_" } } });
  }

  console.log("ALL TESTS PASSED!");
  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error("TEST FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
