import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * App-wide crash-hardening audit — structural regression guards.
 *
 * Context: production builds skip lint + typecheck (next.config.js:
 * eslint.ignoreDuringBuilds / typescript.ignoreBuildErrors), and the Prisma
 * pool is small (connection_limit=5, src/lib/db.ts), so an unguarded
 * top-level `await prisma.*` in a Server Component can reject with P2024
 * ("Timed out fetching a new connection from the connection pool") and crash
 * the whole route into the app error boundary ("Something went wrong").
 *
 * These tests lock in the two mitigations added by the audit:
 *   1. a shared `safe()` query wrapper, used on the public funnel pages;
 *   2. a route-group `error.tsx` boundary for every authed/public group, so a
 *      crash fails in isolation under the nav shell instead of blanking the app.
 */

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

describe("ATOMIC PATHSHALA — App Crash-Hardening Audit", () => {
  describe("Shared safe() query wrapper", () => {
    test("src/lib/safe-query.ts exists and exports safe()", () => {
      assert.ok(exists("src/lib/safe-query.ts"), "safe-query.ts must exist");
      const src = read("src/lib/safe-query.ts");
      assert.match(src, /export async function safe</, "must export an async safe<T>() helper");
      assert.match(src, /catch\s*\(/, "safe() must catch rejections");
      assert.match(src, /return fallback/, "safe() must return the fallback on failure");
      assert.match(src, /"server-only"/, "safe() is a server-only helper");
    });
  });

  describe("Route-group error boundaries", () => {
    // Each group's error.tsx renders INSIDE that group's layout (where one
    // exists), so the nav shell survives a page crash.
    const GROUPS = ["(student)", "(team)/team", "(parent)", "(admin)", "(public)", "guru"] as const;

    for (const group of GROUPS) {
      test(`${group} has an error.tsx boundary`, () => {
        const rel = `src/app/${group}/error.tsx`;
        assert.ok(exists(rel), `${rel} must exist so ${group} fails in isolation`);
        const src = read(rel);
        assert.match(src, /^"use client"/, "a Next.js error boundary must be a Client Component");
        assert.match(src, /export default function/, "must default-export the boundary component");
        assert.match(src, /reset/, "must expose Next's reset() to retry the segment");
        assert.match(src, /SectionError/, "should render the shared SectionError body");
      });
    }

    test("SectionError reports the error and handles stale-chunk reloads", () => {
      const rel = "src/components/common/SectionError.tsx";
      assert.ok(exists(rel), "SectionError.tsx must exist");
      const src = read(rel);
      assert.match(src, /^"use client"/, "SectionError must be a Client Component");
      assert.match(src, /reloadForChunkError/, "must reload on a stale chunk after deploy");
      assert.match(src, /reportClientError/, "must report the client error");
      assert.match(src, /reset\(\)/, "must wire up Try Again to reset()");
    });
  });

  describe("Public funnel pages guard every top-level Prisma query", () => {
    // These unauthenticated landing pages are the acquisition funnel — a
    // transient DB hiccup must degrade to an empty section, never a crash.
    const PAGES = [
      "src/app/(public)/neet/page.tsx",
      "src/app/(public)/jee/page.tsx",
      "src/app/(public)/biology/page.tsx",
      "src/app/(public)/chemistry/page.tsx",
      "src/app/(public)/physics/page.tsx",
      "src/app/(public)/pricing/page.tsx",
      "src/app/(public)/teachers/page.tsx",
    ];

    for (const rel of PAGES) {
      test(`${rel.split("/").slice(-2, -1)[0]} wraps all Prisma calls in safe()`, () => {
        const src = read(rel);
        assert.match(src, /from "@\/lib\/safe-query"/, "must import the safe() wrapper");
        // Every `prisma.<model>.<method>(` must be the argument of a safe(...) call.
        const prismaCalls = src.match(/prisma\.\w+\.\w+\(/g) ?? [];
        assert.ok(prismaCalls.length > 0, "expected at least one Prisma query on this page");
        const safeCalls = src.match(/safe\(/g) ?? [];
        assert.ok(
          safeCalls.length >= prismaCalls.length,
          `expected >= ${prismaCalls.length} safe() wrappers (one per Prisma query), found ${safeCalls.length}`,
        );
        // No Prisma call may sit as a direct, unwrapped element of a Promise.all array.
        assert.doesNotMatch(
          src,
          /Promise\.all\(\[\s*prisma\./,
          "a Prisma call must not be an unguarded direct element of Promise.all",
        );
      });
    }
  });
});
