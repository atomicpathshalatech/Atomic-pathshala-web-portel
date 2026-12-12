import "server-only";

/**
 * Run a Server-Component data query that may fail transiently, and fall back
 * to a safe default instead of throwing — so one slow or unavailable table
 * never takes down the whole route.
 *
 * Two confirmed failure modes this guards against, both of which otherwise
 * bubble an unguarded top-level `await prisma.*` up to the app error
 * boundary (`src/app/error.tsx`) so the user sees "Something went wrong"
 * for the whole page:
 *   - `P2024` ("Timed out fetching a new connection from the connection
 *     pool"): the client pool is small (`connection_limit=5`, see
 *     `src/lib/db.ts`) and a page firing several independent queries in one
 *     `Promise.all` can, under cold-start or load, queue past `pool_timeout`
 *     and reject.
 *   - `P2022` ("The column ... does not exist"): when a migration that adds
 *     columns/tables the generated Prisma client already selects has not yet
 *     been applied to the database, every default-scalar query on that model
 *     throws. (The right fix there is to apply the migration — but a wrapped
 *     query degrades instead of white-screening in the meantime.)
 *
 * Wrapping each query in `safe(...)` degrades that one query to an empty
 * list / null / zero and lets the rest of the page render.
 *
 * This mirrors the local `safe` already used by `src/lib/public-home.ts`;
 * use this shared copy in page/layout Server Components.
 *
 * @example
 *   const [batches, teachers] = await Promise.all([
 *     safe(prisma.batch.findMany({ ... }), []),
 *     safe(prisma.teacher.findMany({ ... }), []),
 *   ]);
 */
export async function safe<T>(p: Promise<T>, fallback: T, label = "safe-query"): Promise<T> {
  try {
    return await p;
  } catch (err) {
    console.error(`[${label}]`, err instanceof Error ? err.message : err);
    return fallback;
  }
}
