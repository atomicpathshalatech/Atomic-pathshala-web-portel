/**
 * RAG backfill — embed NCERT pages and extracted PYQ questions into rag_chunks.
 *
 * Run ONLY after applying the 20261213120000_add_rag_chunk migration
 * (`prisma migrate deploy`) and enabling the pgvector extension on the DB.
 *
 * Usage:
 *   npx tsx scripts/rag-backfill.ts [options]
 *   npm run rag:backfill -- [options]
 *
 * Options:
 *   --source=all|ncert|pyq   Which sources to index (default: all)
 *   --subject=Physics        Only this subject (matches AcademicSubject.name /
 *                            ExtractedQuestion.subject)
 *   --limit=N                Cap rows scanned per source (for a test run)
 *   --concurrency=N          Parallel embeddings (default: 3; keep low for rate limits)
 *   --force                  Re-embed rows that already have a chunk
 *   --dry                    Count what would be indexed; no embeddings, no writes
 *
 * It is resumable: without --force, rows that already have a rag_chunk are skipped,
 * so you can re-run after an interruption.
 */
import type { RagSource } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { indexChunk, deleteChunksForSource, type RagChunkInput } from "@/lib/ai-rag";

interface Opts {
  source: "all" | "ncert" | "pyq";
  subject?: string;
  limit?: number;
  concurrency: number;
  force: boolean;
  dry: boolean;
}

function parseArgs(argv: string[]): Opts {
  const get = (key: string): string | undefined => {
    const hit = argv.find((a) => a === `--${key}` || a.startsWith(`--${key}=`));
    if (!hit) return undefined;
    const eq = hit.indexOf("=");
    return eq === -1 ? "" : hit.slice(eq + 1);
  };
  const has = (key: string) => argv.includes(`--${key}`);

  const sourceRaw = (get("source") || "all").toLowerCase();
  const source: Opts["source"] =
    sourceRaw === "ncert" || sourceRaw === "pyq" ? sourceRaw : "all";
  const limitRaw = get("limit");
  const concRaw = get("concurrency");

  return {
    source,
    subject: get("subject") || undefined,
    limit: limitRaw ? Math.max(1, parseInt(limitRaw, 10)) : undefined,
    concurrency: concRaw ? Math.min(10, Math.max(1, parseInt(concRaw, 10))) : 3,
    force: has("force"),
    dry: has("dry"),
  };
}

/** Run `fn` over `items` with a fixed-size worker pool, logging progress. */
async function runPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<{ ok: number; failed: number }> {
  let next = 0;
  let done = 0;
  let ok = 0;
  let failed = 0;
  const total = items.length;

  const worker = async () => {
    while (next < total) {
      const item = items[next++];
      if (item === undefined) break;
      try {
        await fn(item);
        ok += 1;
      } catch (err) {
        failed += 1;
        console.error(`  ! failed: ${(err as Error).message}`);
      }
      done += 1;
      if (done % 25 === 0 || done === total) {
        console.log(`  ...${done}/${total} (ok ${ok}, failed ${failed})`);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total || 1) }, worker));
  return { ok, failed };
}

/** sourceIds already present in rag_chunks for a given source. */
async function alreadyIndexed(source: RagSource): Promise<Set<string>> {
  const rows = await prisma.ragChunk.findMany({ where: { source }, select: { sourceId: true } });
  return new Set(rows.map((r) => r.sourceId));
}

async function indexOne(input: RagChunkInput, force: boolean): Promise<void> {
  if (force) await deleteChunksForSource(input.source, input.sourceId);
  await indexChunk(input);
}

async function backfillNcert(opts: Opts): Promise<void> {
  console.log("\n[NCERT] scanning pages…");
  const pages = await prisma.ncertPage.findMany({
    where: {
      extractedText: { not: "" },
      ...(opts.subject
        ? { document: { academicSubject: { name: opts.subject } } }
        : {}),
    },
    select: {
      id: true,
      extractedText: true,
      document: {
        select: {
          academicChapterId: true,
          academicSubject: { select: { name: true } },
          academicClass: { select: { name: true } },
        },
      },
    },
    ...(opts.limit ? { take: opts.limit } : {}),
  });

  const candidates = pages.filter((p) => (p.extractedText || "").trim().length > 0);
  const done = opts.force ? new Set<string>() : await alreadyIndexed("NCERT");
  const todo = candidates.filter((p) => !done.has(p.id));

  console.log(
    `[NCERT] ${pages.length} pages, ${candidates.length} with text, ` +
      `${candidates.length - todo.length} already indexed, ${todo.length} to index.`
  );
  if (opts.dry || todo.length === 0) return;

  const inputs: RagChunkInput[] = todo.map((p) => ({
    source: "NCERT",
    sourceId: p.id,
    text: p.extractedText,
    subject: p.document.academicSubject?.name ?? null,
    classExam: p.document.academicClass?.name ?? null,
    board: null,
    year: null,
    topicNodeId: p.document.academicChapterId ?? null,
  }));

  const res = await runPool(inputs, opts.concurrency, (i) => indexOne(i, opts.force));
  console.log(`[NCERT] done: indexed ${res.ok}, failed ${res.failed}.`);
}

async function backfillPyq(opts: Opts): Promise<void> {
  console.log("\n[PYQ] scanning extracted questions…");
  const questions = await prisma.extractedQuestion.findMany({
    where: {
      status: "VERIFIED",
      statement: { not: "" },
      ...(opts.subject ? { subject: opts.subject } : {}),
    },
    select: {
      id: true,
      statement: true,
      subject: true,
      pyqExam: true,
      pyqYear: true,
    },
    ...(opts.limit ? { take: opts.limit } : {}),
  });

  const candidates = questions.filter((q) => (q.statement || "").trim().length > 0);
  const done = opts.force ? new Set<string>() : await alreadyIndexed("PYQ");
  const todo = candidates.filter((q) => !done.has(q.id));

  console.log(
    `[PYQ] ${questions.length} verified questions, ` +
      `${candidates.length - todo.length} already indexed, ${todo.length} to index.`
  );
  if (opts.dry || todo.length === 0) return;

  const inputs: RagChunkInput[] = todo.map((q) => ({
    source: "PYQ",
    sourceId: q.id,
    text: q.statement,
    subject: q.subject ?? null,
    classExam: q.pyqExam ?? null,
    board: null,
    year: q.pyqYear ?? null,
    topicNodeId: null,
  }));

  const res = await runPool(inputs, opts.concurrency, (i) => indexOne(i, opts.force));
  console.log(`[PYQ] done: indexed ${res.ok}, failed ${res.failed}.`);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  console.log(
    `[rag-backfill] source=${opts.source} subject=${opts.subject ?? "all"} ` +
      `limit=${opts.limit ?? "all"} concurrency=${opts.concurrency} ` +
      `force=${opts.force} dry=${opts.dry}`
  );

  if (opts.source === "ncert" || opts.source === "all") await backfillNcert(opts);
  if (opts.source === "pyq" || opts.source === "all") await backfillPyq(opts);

  console.log("\n[rag-backfill] complete.");
}

main()
  .catch((err) => {
    console.error("[rag-backfill] fatal:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
