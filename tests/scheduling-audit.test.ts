import assert from "node:assert/strict";
import Module from "node:module";

// Allow importing Next.js `server-only` modules inside standalone tsx test runner
const origLoad = (Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown })._load = function (
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === "server-only") return {};
  return origLoad.call(this, request, parent, isMain);
};

async function main() {
  const {
    canTeacherStartClass,
    canTeacherEnterClass,
    getEffectiveScheduleStatus,
  } = await import("../src/lib/schedule/access-rules");
  const { cleanupSchedulesForChapter } = await import("../src/lib/schedule/orphan-cleanup");
  const { prisma } = await import("../src/lib/db");

  console.log("1. Testing Class Start Timing Window (T - 15m <= now <= T + Grace)...");
  const baseNow = new Date("2026-12-01T10:00:00.000Z");

  // Case A: Class starts in 30 minutes (before T-15) -> BLOCKED
  const future30 = {
    id: "sched-future-30",
    startsAt: new Date(baseNow.getTime() + 30 * 60_000),
    endsAt: new Date(baseNow.getTime() + 90 * 60_000),
    status: "SCHEDULED",
    type: "LIVE_CLASS",
  };
  assert.equal(canTeacherStartClass(future30, baseNow).allowed, false);
  assert.equal(canTeacherStartClass(future30, baseNow).code, "START_TOO_EARLY");
  assert.equal(canTeacherEnterClass(future30, baseNow).allowed, false);
  assert.equal(canTeacherEnterClass(future30, baseNow).code, "ENTRY_TOO_EARLY");
  assert.equal(getEffectiveScheduleStatus(future30, baseNow), "SCHEDULED");

  // Case B: Class starts in 15 minutes (exact T-15) -> ALLOWED
  const atMinus15 = {
    id: "sched-t-minus-15",
    startsAt: new Date(baseNow.getTime() + 15 * 60_000),
    endsAt: new Date(baseNow.getTime() + 75 * 60_000),
    status: "SCHEDULED",
    type: "LIVE_CLASS",
  };
  assert.equal(canTeacherStartClass(atMinus15, baseNow).allowed, true);
  assert.equal(canTeacherEnterClass(atMinus15, baseNow).allowed, true);

  // Case C: Class started 20 minutes ago (within 60m duration/grace) -> ALLOWED
  const withinGrace = {
    id: "sched-within-grace",
    startsAt: new Date(baseNow.getTime() - 20 * 60_000),
    endsAt: new Date(baseNow.getTime() + 40 * 60_000),
    status: "SCHEDULED",
    type: "LIVE_CLASS",
  };
  assert.equal(canTeacherStartClass(withinGrace, baseNow).allowed, true);
  assert.equal(canTeacherEnterClass(withinGrace, baseNow).allowed, true);

  // Case D: 8-day-old scheduled class -> STRICTLY BLOCKED & EXPIRED
  const eightDaysOld = {
    id: "sched-8-days-old",
    startsAt: new Date(baseNow.getTime() - 8 * 24 * 3600_000),
    endsAt: new Date(baseNow.getTime() - 8 * 24 * 3600_000 + 60 * 60_000),
    status: "SCHEDULED",
    type: "LIVE_CLASS",
  };
  const oldStartEval = canTeacherStartClass(eightDaysOld, baseNow);
  const oldEnterEval = canTeacherEnterClass(eightDaysOld, baseNow);
  assert.equal(oldStartEval.allowed, false);
  assert.equal(oldStartEval.isCancelled, true);
  assert.equal(oldEnterEval.allowed, false);
  assert.equal(oldEnterEval.isCancelled, true);
  assert.equal(getEffectiveScheduleStatus(eightDaysOld, baseNow), "CANCELLED");
  console.log("   PASS: T-15m, grace period, and 8-day-old expiry rules enforced.");

  console.log("2. Testing Chapter Deletion Schedule Cleanup in PostgreSQL...");
  const subject = await prisma.subject.findFirst({ select: { id: true } });
  const batch = await prisma.batch.findFirst({ select: { id: true } });
  const user = await prisma.user.findFirst({ select: { id: true } });

  if (subject && batch && user) {
    const ch = await prisma.chapter.create({
      data: {
        title: "__TEST_ORPHAN_CLEANUP_CHAPTER__",
        subjectId: subject.id,
        order: 9999,
        status: "DRAFT",
      },
    });
    const sched = await prisma.batchSchedule.create({
      data: {
        batchId: batch.id,
        chapterId: ch.id,
        title: "__TEST_ORPHAN_CLASS__",
        type: "LIVE_CLASS",
        status: "SCHEDULED",
        startsAt: new Date(Date.now() + 2 * 3600_000),
        endsAt: new Date(Date.now() + 3 * 3600_000),
        createdById: user.id,
      },
    });

    const cleanupRes = await prisma.$transaction(async (tx) => {
      const res = await cleanupSchedulesForChapter(ch.id, { force: false, tx });
      await tx.chapter.delete({ where: { id: ch.id } });
      return res;
    });

    assert.equal(cleanupRes.deletedCount, 1);
    const orphanCheck = await prisma.batchSchedule.findUnique({ where: { id: sched.id } });
    assert.equal(orphanCheck, null, "Expected unstarted schedule to be deleted with chapter");
    console.log("   PASS: Chapter deletion cleaned up associated schedule with zero orphans.");
  } else {
    console.log("   SKIP: No seed subject/batch/user found for DB chapter cleanup check.");
  }

  console.log("ALL SCHEDULING AUDIT TESTS PASSED.");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("SCHEDULING TEST FAILED:", err);
  process.exit(1);
});
