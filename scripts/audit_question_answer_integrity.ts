/**
 * READ-ONLY audit of existing questions (Problem: "Old questions").
 *
 * This script ONLY READS. It never updates, creates or deletes anything. It
 * produces a CSV so a human can review and approve each fix manually.
 *
 * For every question it reports the issues asked for:
 *   - stored answer differs from the answer concluded in the solution
 *   - English and Hindi correct-answer keys differ
 *   - an empty statement or an empty option
 *   - raw ^{ or _{ (or a LaTeX command) still visible after rendering
 *
 * Rows for LIVE tests come first, then UPCOMING, then other tests, then
 * questions in no test.
 *
 * Usage (pick the DB with DATABASE_URL in the environment you intend to audit):
 *   npx tsx scripts/audit_question_answer_integrity.ts > question-audit.csv
 *   # or:  npx tsx scripts/audit_question_answer_integrity.ts --out question-audit.csv
 */
import { PrismaClient } from "@prisma/client";
import { writeFileSync } from "node:fs";
import {
  deriveConcludedOption,
  normalizeKeys,
  bilingualKeysConflict,
} from "../src/lib/questions/answer-consistency";
import { renderFormulaContent, hasUnrenderedLatex } from "../src/lib/test-portal/formula";

const prisma = new PrismaClient();

type TestState = "LIVE" | "UPCOMING" | "CLOSED" | "DRAFT";
const STATE_ORDER: Record<TestState, number> = { LIVE: 0, UPCOMING: 1, CLOSED: 2, DRAFT: 3 };

function testState(status: string, openTime: Date | null, closeTime: Date | null, now: Date): TestState {
  if (status !== "PUBLISHED") return "DRAFT";
  if (openTime && openTime.getTime() > now.getTime()) return "UPCOMING";
  if (closeTime && closeTime.getTime() < now.getTime()) return "CLOSED";
  return "LIVE";
}

/** Values of an options JSON, whether it is an object {A,B,..} or an array. */
function optionValues(options: unknown): string[] {
  if (!options) return [];
  if (Array.isArray(options)) return options.map((v) => (v == null ? "" : String(v)));
  if (typeof options === "object") return Object.values(options as Record<string, unknown>).map((v) => (v == null ? "" : String(v)));
  return [];
}

function hasRawLatexAnywhere(texts: string[]): boolean {
  return texts.some((t) => t && hasUnrenderedLatex(renderFormulaContent(t)));
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const now = new Date();

  // Membership: questionId -> list of { testName, state }. READ ONLY.
  const tests = await prisma.test.findMany({
    select: {
      title: true,
      status: true,
      openTime: true,
      closeTime: true,
      sections: { select: { questions: { select: { questionId: true } } } },
    },
  });
  const membership = new Map<string, { testName: string; state: TestState }[]>();
  for (const t of tests) {
    const state = testState(t.status as string, t.openTime, t.closeTime, now);
    for (const sec of t.sections) {
      for (const sq of sec.questions) {
        const arr = membership.get(sq.questionId) || [];
        arr.push({ testName: t.title, state });
        membership.set(sq.questionId, arr);
      }
    }
  }

  const questions = await prisma.question.findMany({
    select: {
      id: true,
      questionCode: true,
      subject: true,
      type: true,
      translations: { select: { language: true, statement: true, options: true, correctOptionIds: true, solution: true } },
    },
  });

  type Row = {
    questionCode: string;
    testName: string;
    isLive: string;
    testState: TestState | "NONE";
    storedAnswer: string;
    solutionAnswer: string;
    issues: string;
    sortKey: number;
  };
  const rows: Row[] = [];

  for (const q of questions) {
    const en = q.translations.find((t) => (t.language || "").toUpperCase().startsWith("EN"));
    const hi = q.translations.find((t) => (t.language || "").toUpperCase().startsWith("HI"));

    const storedKeys = normalizeKeys(en?.correctOptionIds ?? hi?.correctOptionIds);
    const concluded = deriveConcludedOption(en?.solution ?? hi?.solution, en?.options ?? hi?.options);
    const solKeys = concluded.keys;

    const issues: string[] = [];

    // 1. stored answer differs from the solution (only when the solution concludes one)
    const isMcq = !["INTEGER", "NUMERIC"].includes(String(q.type));
    if (isMcq && solKeys.length && storedKeys.length) {
      const same = storedKeys.length === solKeys.length && storedKeys.every((k) => solKeys.includes(k));
      if (!same) issues.push("ANSWER_VS_SOLUTION");
    }
    if (isMcq && storedKeys.length === 0) issues.push("NO_STORED_ANSWER");

    // 2. English and Hindi keys differ
    if (bilingualKeysConflict(en?.correctOptionIds, hi?.correctOptionIds)) issues.push("EN_HI_KEY_DIFF");

    // 3. empty statement or option
    for (const tr of [en, hi].filter(Boolean) as NonNullable<typeof en>[]) {
      const lang = (tr.language || "").toUpperCase().startsWith("HI") ? "HI" : "EN";
      if (!tr.statement || !tr.statement.trim()) issues.push(`EMPTY_STATEMENT_${lang}`);
      if (optionValues(tr.options).some((o) => !o.trim())) issues.push(`EMPTY_OPTION_${lang}`);
    }

    // 4. raw ^{ / _{ / LaTeX command still visible after rendering
    const texts: string[] = [];
    for (const tr of [en, hi].filter(Boolean) as NonNullable<typeof en>[]) {
      if (tr.statement) texts.push(tr.statement);
      texts.push(...optionValues(tr.options));
    }
    if (hasRawLatexAnywhere(texts)) issues.push("RAW_LATEX_VISIBLE");

    if (issues.length === 0) continue; // only report problems

    const storedAnswer = storedKeys.join("/");
    const solutionAnswer = solKeys.join("/");
    const memberships = membership.get(q.id);

    if (!memberships || memberships.length === 0) {
      rows.push({
        questionCode: q.questionCode || q.id,
        testName: "",
        isLive: "no",
        testState: "NONE",
        storedAnswer,
        solutionAnswer,
        issues: issues.join("; "),
        sortKey: 4,
      });
    } else {
      for (const m of memberships) {
        rows.push({
          questionCode: q.questionCode || q.id,
          testName: m.testName,
          isLive: m.state === "LIVE" ? "yes" : "no",
          testState: m.state,
          storedAnswer,
          solutionAnswer,
          issues: issues.join("; "),
          sortKey: STATE_ORDER[m.state],
        });
      }
    }
  }

  // LIVE and UPCOMING tests first.
  rows.sort((a, b) => a.sortKey - b.sortKey || a.questionCode.localeCompare(b.questionCode));

  const header = ["question_code", "test_name", "is_live", "test_state", "stored_answer", "solution_answer", "issues"];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push([r.questionCode, r.testName, r.isLive, r.testState, r.storedAnswer, r.solutionAnswer, r.issues].map(csvCell).join(","));
  }
  const csv = lines.join("\n") + "\n";

  const outIdx = process.argv.indexOf("--out");
  if (outIdx !== -1 && process.argv[outIdx + 1]) {
    writeFileSync(process.argv[outIdx + 1], csv);
    console.error(`Wrote ${rows.length} flagged rows to ${process.argv[outIdx + 1]}`);
  } else {
    process.stdout.write(csv);
    console.error(`# ${rows.length} flagged rows`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
