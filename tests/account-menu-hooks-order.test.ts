import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Regression guard for React error #310 ("rendered more hooks than during the
 * previous render") when a student opened their profile / account menu.
 *
 * Root cause: StudentShell's AccountMenu called the useIsNativeApp() hook
 * INSIDE the `{open && ( ... )}` dropdown JSX. While the menu was closed the
 * hook was not called (3 hooks); opening it rendered the dropdown and called
 * the hook (useState + useEffect => 5 hooks). The hook count changed between
 * renders, which React forbids, so the page crashed to the error boundary.
 *
 * Hooks must be called unconditionally at the top of the component, never
 * inside conditionally-rendered JSX.
 */

const ROOT = process.cwd();

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(rel));
    else if (entry.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

const shell = readFileSync(join(ROOT, "src/components/student/StudentShell.tsx"), "utf8");

test("StudentShell calls useIsNativeApp at the top level, not inside JSX", () => {
  assert.match(
    shell,
    /const\s+\w+\s*=\s*useIsNativeApp\(\)/,
    "useIsNativeApp() must be assigned to a variable at the top of the component"
  );
});

// A hook invoked directly inside a `{ ... && ... }` JSX conditional is the
// exact Rules-of-Hooks violation that caused #310. Forbid it across every
// student client component, not just the one we fixed.
const HOOK_IN_JSX_CONDITIONAL = /\{\s*!?\s*use[A-Z]\w*\([^)]*\)\s*&&/;

test("no student component calls a hook inside a JSX && conditional", () => {
  const files = walk("src/components/student");
  assert.ok(files.length > 0, "expected to scan some student components");
  const offenders: string[] = [];
  for (const rel of files) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    src.split("\n").forEach((line, i) => {
      // ignore commented lines (the fix documents the old pattern in prose)
      const code = line.replace(/\/\/.*$/, "");
      if (HOOK_IN_JSX_CONDITIONAL.test(code)) offenders.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `hook called inside JSX conditional (React #310 risk):\n${offenders.join("\n")}`
  );
});
