import "server-only";
import { prisma } from "@/lib/db";

/**
 * Point 6 — the Goal graph resolvers.
 *
 * These layer on top of the existing batch-access model; they do NOT replace
 * `resolveBatchAccess` (src/lib/batch/entitlement.ts), which stays the single
 * source of truth for "can this user open this batch's content". These answer
 * the goal/feature questions the old `targetExam` string could not:
 *   - which batches are synced under a goal,
 *   - which goals a batch belongs to (a batch can be in several),
 *   - which features a student should SEE (common vs purchase-gated).
 */

/** Active goals a batch is listed under, in display order. */
export async function goalsForBatch(batchId: string) {
  return prisma.goal.findMany({
    where: { isActive: true, batchLinks: { some: { batchId } } },
    orderBy: { sortOrder: "asc" },
  });
}

/** Batches synced under a goal. */
export async function batchesForGoal(goalId: string) {
  return prisma.batch.findMany({
    where: { goalLinks: { some: { goalId } } },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * The set of feature keys a student should see, applying the requirement
 * exactly:
 *   (a) GOAL_COMMON feature  -> visible if the student owns ANY active batch
 *       that belongs to that feature's goal, and
 *   (b) BATCH_SPECIFIC feature -> visible ONLY if the student has an ACTIVE
 *       enrollment in a batch that carries it (i.e. they actually bought it).
 *
 * Deliberately keyed off ACTIVE BatchEnrollment rows, NOT off an active
 * platform subscription: a blanket subscription must not silently unlock a
 * batch-specific perk the student never bought — that is the whole point of
 * the BATCH_SPECIFIC scope. (Standalone products, e.g. a Test Series bought
 * on its own, are represented as their own ACTIVE enrollment / entitlement
 * row and so flow through the same ownedBatchIds path.)
 */
export async function studentVisibleFeatureKeys(userId: string): Promise<Set<string>> {
  const keys = new Set<string>();

  const student = await prisma.student.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (!student) return keys;

  const enrollments = await prisma.batchEnrollment.findMany({
    where: { studentId: student.id, status: "ACTIVE" },
    select: { batchId: true },
  });
  const ownedBatchIds = [...new Set(enrollments.map((e) => e.batchId))];
  if (ownedBatchIds.length === 0) return keys;

  // (b) batch-specific features carried by the batches they own
  const batchFeatures = await prisma.batchFeature.findMany({
    where: { batchId: { in: ownedBatchIds } },
    select: { feature: { select: { key: true } } },
  });
  for (const bf of batchFeatures) keys.add(bf.feature.key);

  // (a) goal-common features for every goal those owned batches belong to
  const goalLinks = await prisma.goalBatch.findMany({
    where: { batchId: { in: ownedBatchIds } },
    select: { goalId: true },
  });
  const goalIds = [...new Set(goalLinks.map((g) => g.goalId))];
  if (goalIds.length > 0) {
    const goalFeatures = await prisma.goalFeature.findMany({
      where: { goalId: { in: goalIds }, feature: { scope: "GOAL_COMMON" } },
      select: { feature: { select: { key: true } } },
    });
    for (const gf of goalFeatures) keys.add(gf.feature.key);
  }

  return keys;
}

/** Convenience guard for a single feature key. */
export async function studentHasFeature(userId: string, featureKey: string): Promise<boolean> {
  const keys = await studentVisibleFeatureKeys(userId);
  return keys.has(featureKey);
}
