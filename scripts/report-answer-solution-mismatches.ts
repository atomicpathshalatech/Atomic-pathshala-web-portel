/**
 * Module 5 — read-only answer ↔ solution mismatch report.
 *
 * Scans BOTH question stores and lists every row whose written solution
 * CONFIDENTLY concludes a different option than its stored correct answer
 * (the "displayed A, solution proves B" bug). It writes NOTHING to the
 * database — it only reads and prints a report — so it is safe to run against
 * production. The new write-time gates (manual create/edit, AI generation
 * persist, student evaluation) stop NEW mismatches; this surfaces the rows
 * that were already saved before those gates existed, for manual reconciliation.
 *
 * Usage:
 *   npx tsx scripts/report-answer-solution-mismatches.ts [--limit N] [--json out.json]
 *
 *   --limit N   scan at most N rows per store (default: all, in batches)
 *   --json FILE write the full machine-readable report to FILE
 *
 * Confidence is "explicit" by default for the authored bank (only an explicit
 * answer marker in the solution triggers a flag) and "parenthetical" for the
 * ai_chat quiz bank (its explanations usually end in "(B)"). Prose solutions
 * that name no option are never flagged.
 */
import { writeFileSync } from "fs";
import { prisma } from "../src/lib/db";
import {
  assertAnswerConsistency,
  deriveConcludedIndex,
  type ConsistencyResult,
} from "../src/lib/questions/answer-consistency";

const BATCH = 500;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const limitArg = arg("--limit");
const LIMIT = limitArg ? Math.max(1, Number(limitArg)) : Infinity;
const JSON_OUT = arg("--json");

interface AuthoredHit {
  store: "Question";
  questionId: string;
  questionCode: string | null;
  language: string;
  type: string | null;
  subject: string;
  chapter: string;
  result: ConsistencyResult;
}

interface QuizHit {
  store: "QuestionBank";
  id: string;
  language: string;
  subject: string;
  storedIndex: number;
  concludedIndex: number;
}

async function scanAuthored(): Promise<AuthoredHit[]> {
  const hits: AuthoredHit[] = [];
  let skip = 0;
  let scanned = 0;
  for (;;) {
    const take = Math.min(BATCH, LIMIT - scanned);
    if (take <= 0) break;
    const rows = await prisma.questionTranslation.findMany({
      where: { solution: { not: null } },
      select: {
        language: true,
        options: true,
        correctOptionIds: true,
        solution: true,
        question: {
          select: { id: true, questionCode: true, type: true, subject: true, chapter: true },
        },
      },
      orderBy: { questionId: "asc" },
      skip,
      take,
    });
    if (rows.length === 0) break;
    for (const r of rows) {
      scanned++;
      const result = assertAnswerConsistency({
        type: r.question.type,
        correctOptionIds: r.correctOptionIds,
        solution: r.solution,
        options: r.options,
      });
      if (!result.ok) {
        hits.push({
          store: "Question",
          questionId: r.question.id,
          questionCode: r.question.questionCode,
          language: r.language,
          type: r.question.type,
          subject: r.question.subject,
          chapter: r.question.chapter,
          result,
        });
      }
    }
    skip += rows.length;
    if (rows.length < take) break;
  }
  return hits;
}

async function scanQuizBank(): Promise<QuizHit[]> {
  const hits: QuizHit[] = [];
  let skip = 0;
  let scanned = 0;
  for (;;) {
    const take = Math.min(BATCH, LIMIT - scanned);
    if (take <= 0) break;
    const rows = await prisma.questionBank.findMany({
      select: {
        id: true,
        language: true,
        subject: true,
        options: true,
        correctIndex: true,
        explanation: true,
        questionType: true,
      },
      orderBy: { id: "asc" },
      skip,
      take,
    });
    if (rows.length === 0) break;
    for (const r of rows) {
      scanned++;
      // Numeric types carry no option letters — skip, matching the engine.
      if (/INTEGER|NUMERIC/i.test(r.questionType)) continue;
      const concluded = deriveConcludedIndex(r.explanation, r.options);
      if (concluded !== null && concluded !== r.correctIndex) {
        hits.push({
          store: "QuestionBank",
          id: r.id,
          language: r.language,
          subject: r.subject,
          storedIndex: r.correctIndex,
          concludedIndex: concluded,
        });
      }
    }
    skip += rows.length;
    if (rows.length < take) break;
  }
  return hits;
}

async function main() {
  console.log("Module 5 — answer ↔ solution mismatch report (READ ONLY)\n");

  const authored = await scanAuthored();
  const quiz = await scanQuizBank();

  console.log(`Authored Question bank : ${authored.length} confident mismatch(es)`);
  console.log(`ai_chat QuestionBank   : ${quiz.length} confident mismatch(es)\n`);

  const sampleAuthored = authored.slice(0, 20);
  if (sampleAuthored.length > 0) {
    console.log("--- Authored bank (first 20) ---");
    for (const h of sampleAuthored) {
      console.log(
        `  ${h.questionCode ?? h.questionId} [${h.language}] ${h.subject}/${h.chapter} (${h.type}) ` +
          `stored=[${h.result.stored.join(",")}] solution=[${h.result.concluded.join(",")}]`
      );
    }
    console.log("");
  }

  const sampleQuiz = quiz.slice(0, 20);
  if (sampleQuiz.length > 0) {
    console.log("--- ai_chat QuestionBank (first 20) ---");
    for (const h of sampleQuiz) {
      console.log(
        `  ${h.id} [${h.language}] ${h.subject} stored=${h.storedIndex} solution=${h.concludedIndex}`
      );
    }
    console.log("");
  }

  if (JSON_OUT) {
    writeFileSync(JSON_OUT, JSON.stringify({ authored, quiz }, null, 2), "utf8");
    console.log(`Full report written to ${JSON_OUT}`);
  }

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
