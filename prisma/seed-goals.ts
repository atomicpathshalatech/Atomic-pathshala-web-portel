/**
 * Point 6 backfill — run ONCE after the `20261213130000_goals_features`
 * migration is deployed:  `tsx prisma/seed-goals.ts`
 *
 * 1. Upserts the canonical Goal rows.
 * 2. Links every existing Batch to a Goal by normalising its `targetExam`
 *    string, so the new Goal graph starts in sync with current data without
 *    touching the old string field.
 *
 * Idempotent: safe to re-run. It never deletes links a human added by hand
 * (it only creates missing goal<->batch links from targetExam).
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const GOALS: { key: string; name: string; sortOrder: number }[] = [
  { key: "NEET_UG", name: "NEET UG", sortOrder: 1 },
  { key: "JEE", name: "JEE", sortOrder: 2 },
  { key: "CLASS_12", name: "Class 12", sortOrder: 3 },
  { key: "CLASS_11", name: "Class 11", sortOrder: 4 },
  { key: "CLASS_10", name: "Class 10", sortOrder: 5 },
  { key: "FOUNDATION", name: "Foundation", sortOrder: 6 },
  { key: "CUET_UG", name: "CUET UG", sortOrder: 7 },
];

/** Map a free-text targetExam to a canonical Goal key, or null if unknown. */
function goalKeyFor(targetExam: string | null | undefined): string | null {
  if (!targetExam) return null;
  const t = targetExam.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (t.includes("NEET")) return "NEET_UG";
  if (t.includes("JEE")) return "JEE";
  if (t.includes("CUET")) return "CUET_UG";
  if (t.includes("FOUNDATION")) return "FOUNDATION";
  if (t.includes("12")) return "CLASS_12";
  if (t.includes("11")) return "CLASS_11";
  if (t.includes("10")) return "CLASS_10";
  return null;
}

async function main() {
  // 1. Canonical goals
  const keyToId = new Map<string, string>();
  for (const g of GOALS) {
    const row = await prisma.goal.upsert({
      where: { key: g.key },
      update: { name: g.name, sortOrder: g.sortOrder },
      create: { key: g.key, name: g.name, sortOrder: g.sortOrder },
      select: { id: true, key: true },
    });
    keyToId.set(row.key, row.id);
  }
  console.log(`Seeded ${keyToId.size} goals.`);

  // 2. Link existing batches by their targetExam string
  const batches = await prisma.batch.findMany({ select: { id: true, targetExam: true, name: true } });
  let linked = 0;
  let unmatched: string[] = [];
  for (const b of batches) {
    const key = goalKeyFor(b.targetExam);
    const goalId = key ? keyToId.get(key) : undefined;
    if (!goalId) {
      unmatched.push(`${b.name} (targetExam=${b.targetExam ?? "null"})`);
      continue;
    }
    await prisma.goalBatch.upsert({
      where: { goalId_batchId: { goalId, batchId: b.id } },
      update: {},
      create: { goalId, batchId: b.id },
    });
    linked++;
  }
  console.log(`Linked ${linked}/${batches.length} batches to a goal.`);
  if (unmatched.length) {
    console.log(`\nUnmatched (link these to a goal by hand in the admin UI):`);
    for (const u of unmatched) console.log(`  - ${u}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
