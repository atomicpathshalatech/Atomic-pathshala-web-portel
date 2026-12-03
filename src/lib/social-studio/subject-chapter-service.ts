import "server-only";
import { prisma } from "@/lib/db";
import type { SocialStudioContext } from "./auth";
import { resolveStudioDateRange } from "./date-filters";

export interface SubjectReportData {
  subject: string;
  totalQuestionsAttempted: number;
  correctResponses: number;
  incorrectResponses: number;
  avgAccuracy: number | null;
  difficultyDistribution: { difficulty: string; count: number; accuracy: number | null }[];
  strongestChapters: { chapter: string; attempted: number; correct: number; accuracy: number }[];
  weakestChapters: { chapter: string; attempted: number; correct: number; accuracy: number }[];
  allChapters: { chapter: string; attempted: number; correct: number; incorrect: number; accuracy: number }[];
  shareablePresets: {
    id: string;
    title: string;
    subtitle: string;
    headlineMetric: string;
    items: { label: string; value: string }[];
  }[];
}

export async function getSubjectChapterInsights(
  _ctx: SocialStudioContext,
  options?: { subject?: string; preset?: string; from?: string; to?: string }
): Promise<{ subjects: SubjectReportData[]; rangeLabel: string }> {
  const range = resolveStudioDateRange(options?.preset ?? "30d", options?.from, options?.to);
  const targetSubjects = options?.subject
    ? [options.subject]
    : ["Physics", "Chemistry", "Biology"];

  const answers = await prisma.attemptAnswer.findMany({
    where: {
      attempt: {
        status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] },
        submittedAt: { gte: range.start, lte: range.end },
      },
      question: {
        subject: { in: targetSubjects, mode: "insensitive" },
      },
    },
    select: {
      isCorrect: true,
      selectedOptionIds: true,
      question: {
        select: {
          subject: true,
          chapter: true,
          difficulty: true,
        },
      },
    },
    take: 25000,
  });

  const bySubject = new Map<
    string,
    {
      attempted: number;
      correct: number;
      incorrect: number;
      chapters: Map<string, { attempted: number; correct: number; incorrect: number }>;
      difficulties: Map<string, { attempted: number; correct: number }>;
    }
  >();

  for (const s of targetSubjects) {
    bySubject.set(s.toLowerCase(), {
      attempted: 0,
      correct: 0,
      incorrect: 0,
      chapters: new Map(),
      difficulties: new Map(),
    });
  }

  for (const ans of answers) {
    const selected = Array.isArray(ans.selectedOptionIds) ? ans.selectedOptionIds : [];
    if (selected.length === 0) continue;

    const subjKey = ans.question.subject.toLowerCase();
    const bucket = bySubject.get(subjKey);
    if (!bucket) continue;

    bucket.attempted += 1;
    if (ans.isCorrect === true) bucket.correct += 1;
    else if (ans.isCorrect === false) bucket.incorrect += 1;

    const chName = ans.question.chapter || "General";
    const ch = bucket.chapters.get(chName) ?? { attempted: 0, correct: 0, incorrect: 0 };
    ch.attempted += 1;
    if (ans.isCorrect === true) ch.correct += 1;
    else if (ans.isCorrect === false) ch.incorrect += 1;
    bucket.chapters.set(chName, ch);

    const diffName = ans.question.difficulty || "MEDIUM";
    const df = bucket.difficulties.get(diffName) ?? { attempted: 0, correct: 0 };
    df.attempted += 1;
    if (ans.isCorrect === true) df.correct += 1;
    bucket.difficulties.set(diffName, df);
  }

  const subjects: SubjectReportData[] = targetSubjects.map((subj) => {
    const data = bySubject.get(subj.toLowerCase())!;
    const avgAccuracy =
      data.attempted > 0 ? Number(((data.correct / data.attempted) * 100).toFixed(1)) : null;

    const allChapters = Array.from(data.chapters.entries()).map(([chapter, c]) => ({
      chapter,
      attempted: c.attempted,
      correct: c.correct,
      incorrect: c.incorrect,
      accuracy: c.attempted > 0 ? Number(((c.correct / c.attempted) * 100).toFixed(1)) : 0,
    }));

    const qualifiedChapters = allChapters.filter((c) => c.attempted >= 3);
    const strongestChapters = [...qualifiedChapters]
      .sort((a, b) => b.accuracy - a.accuracy)
      .slice(0, 5);
    const weakestChapters = [...qualifiedChapters]
      .sort((a, b) => a.accuracy - b.accuracy)
      .slice(0, 5);

    const difficultyDistribution = Array.from(data.difficulties.entries()).map(
      ([difficulty, d]) => ({
        difficulty,
        count: d.attempted,
        accuracy: d.attempted > 0 ? Number(((d.correct / d.attempted) * 100).toFixed(1)) : null,
      })
    );

    const shareablePresets: SubjectReportData["shareablePresets"] = [
      {
        id: `${subj.toLowerCase()}-overview`,
        title: `${subj} – Student Performance Overview`,
        subtitle: `Based on ${data.attempted.toLocaleString()} real question responses (${range.label})`,
        headlineMetric: avgAccuracy !== null ? `${avgAccuracy}% Avg Accuracy` : "Data unavailable",
        items: strongestChapters.slice(0, 4).map((c) => ({
          label: c.chapter,
          value: `${c.accuracy}%`,
        })),
      },
      {
        id: `${subj.toLowerCase()}-challenging`,
        title: `${subj} – Top 5 Most Challenging Chapters`,
        subtitle: `Where students are losing marks (${range.label})`,
        headlineMetric:
          weakestChapters[0] ? `Lowest: ${weakestChapters[0].accuracy}%` : "Insufficient data",
        items: weakestChapters.map((c) => ({
          label: c.chapter,
          value: `${c.accuracy}% (${c.incorrect} wrong)`,
        })),
      },
    ];

    return {
      subject: subj,
      totalQuestionsAttempted: data.attempted,
      correctResponses: data.correct,
      incorrectResponses: data.incorrect,
      avgAccuracy,
      difficultyDistribution,
      strongestChapters,
      weakestChapters,
      allChapters: allChapters.sort((a, b) => b.attempted - a.attempted),
      shareablePresets,
    };
  });

  return { subjects, rangeLabel: range.label };
}
