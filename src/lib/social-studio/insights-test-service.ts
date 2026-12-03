import "server-only";
import { prisma } from "@/lib/db";
import type { SocialStudioContext } from "./auth";

export interface TestCatalogItem {
  id: string;
  name: string;
  code: string | null;
  testSeriesId: string | null;
  testSeriesName: string | null;
  status: string;
  openTime: string | null;
  createdAt: string;
  durationMin: number;
  correctMarks: number;
  incorrectMarks: number;
  questionCount: number;
  maxMarks: number;
  attemptCount: number;
}

export interface SubjectBreakdownItem {
  subject: string;
  questionCount: number;
  avgScore: number | null;
  maxMarks: number;
  avgAccuracy: number | null;
  avgAttempted: number | null;
  avgCorrect: number | null;
  avgIncorrect: number | null;
  avgUnattempted: number | null;
}

export interface QuestionInsightItem {
  questionNumber: number;
  questionId: string;
  subject: string;
  chapter: string;
  configuredDifficulty: string;
  observedDifficulty: "EASY" | "MODERATE" | "DIFFICULT" | "INSUFFICIENT_DATA";
  totalResponses: number;
  correctPct: number | null;
  incorrectPct: number | null;
  unattemptedPct: number | null;
  optionDistribution: Record<string, number>;
  dominantWrongOption: { option: string; pct: number } | null;
}

export interface ChapterInsightItem {
  subject: string;
  chapter: string;
  questionCount: number;
  avgAccuracy: number | null;
  avgScoreContribution: number | null;
  classification: "STRONG" | "MODERATE" | "WEAK" | "INSUFFICIENT_DATA";
}

export interface StudentTestPerformanceRow {
  rank: number;
  studentId: string;
  displayName: string;
  isAnonymized: boolean;
  batchName: string | null;
  marks: number;
  maxMarks: number;
  accuracy: number | null;
  attempted: number;
  correct: number;
  incorrect: number;
  timeTakenSec: number | null;
  previousTestDelta: number | null;
}

export interface TestComparisonResult {
  comparable: boolean;
  warnings: string[];
  testA: { id: string; name: string; maxMarks: number; questionCount: number; avgMarks: number | null; avgAccuracy: number | null; appeared: number };
  testB: { id: string; name: string; maxMarks: number; questionCount: number; avgMarks: number | null; avgAccuracy: number | null; appeared: number };
  subjectComparison: {
    subject: string;
    testAAccuracy: number | null;
    testBAccuracy: number | null;
    deltaAccuracy: number | null;
  }[];
}

export interface TestInsightsDetail {
  overview: {
    testId: string;
    name: string;
    testDate: string;
    testSeriesName: string | null;
    totalRegistered: number | null;
    appeared: number;
    absent: number | null;
    completionRate: number | null;
    maxMarks: number;
    questionCount: number;
    correctMarks: number;
    incorrectMarks: number;
    avgMarks: number | null;
    highestMarks: number | null;
    lowestMarks: number | null;
    medianMarks: number | null;
    avgAccuracy: number | null;
    avgAttempted: number | null;
    avgTimeTakenSec: number | null;
  };
  subjectAnalysis: SubjectBreakdownItem[];
  questionAnalysis: QuestionInsightItem[];
  highlights: {
    mostDifficult: QuestionInsightItem[];
    easiest: QuestionInsightItem[];
    maxIncorrect: QuestionInsightItem[];
    maxUnattempted: QuestionInsightItem[];
    commonWrongOptionTraps: QuestionInsightItem[];
  };
  chapterAnalysis: ChapterInsightItem[];
  studentPerformance: StudentTestPerformanceRow[];
  comparison: TestComparisonResult | null;
}

export async function getTestInsightsCatalog(ctx: SocialStudioContext) {
  const [series, tests, batches] = await Promise.all([
    prisma.testSeries.findMany({
      select: { id: true, name: true, examType: true, className: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.test.findMany({
      where: { archived: false },
      select: {
        id: true,
        name: true,
        code: true,
        testSeriesId: true,
        status: true,
        openTime: true,
        createdAt: true,
        durationMin: true,
        correctMarks: true,
        incorrectMarks: true,
        testSeries: { select: { name: true } },
        _count: { select: { sectionQuestions: true, attempts: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 150,
    }),
    prisma.batch.findMany({
      where:
        !ctx.isAdmin && ctx.roleName === "TEACHER" && ctx.teacherBatchIds.length > 0
          ? { id: { in: ctx.teacherBatchIds } }
          : undefined,
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 100,
    }),
  ]);

  const items: TestCatalogItem[] = tests.map((t) => ({
    id: t.id,
    name: t.name,
    code: t.code,
    testSeriesId: t.testSeriesId,
    testSeriesName: t.testSeries?.name ?? null,
    status: t.status,
    openTime: t.openTime ? t.openTime.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    durationMin: t.durationMin,
    correctMarks: t.correctMarks,
    incorrectMarks: t.incorrectMarks,
    questionCount: t._count.sectionQuestions,
    maxMarks: t._count.sectionQuestions * t.correctMarks,
    attemptCount: t._count.attempts,
  }));

  return { series, tests: items, batches };
}

function computeMedian(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? null;
  }
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left === undefined || right === undefined) return null;
  return Number(((left + right) / 2).toFixed(2));
}

export async function getTestInsightsDetail(
  ctx: SocialStudioContext,
  testId: string,
  options?: { batchId?: string; studentClass?: string; compareTestId?: string }
): Promise<TestInsightsDetail | null> {
  const test = await prisma.test.findUnique({
    where: { id: testId },
    include: {
      testSeries: { select: { id: true, name: true } },
      batchSchedule: { select: { batchId: true } },
      sections: {
        orderBy: { order: "asc" },
        include: {
          questions: {
            orderBy: { order: "asc" },
            include: {
              question: {
                select: {
                  id: true,
                  subject: true,
                  chapter: true,
                  difficulty: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!test) return null;

  // Determine registered students if test belongs to a batch schedule
  let totalRegistered: number | null = null;
  if (test.batchSchedule?.batchId) {
    totalRegistered = await prisma.batchEnrollment.count({
      where: { batchId: test.batchSchedule.batchId, status: "ACTIVE" },
    });
  }

  const allAttempts = await prisma.attempt.findMany({
    where: {
      testId,
      student: {
        ...(options?.studentClass ? { class: options.studentClass } : {}),
        ...(options?.batchId
          ? { batchEnrollments: { some: { batchId: options.batchId, status: "ACTIVE" } } }
          : {}),
      },
    },
    include: {
      student: {
        select: {
          id: true,
          studentIdCode: true,
          user: { select: { name: true } },
          batchEnrollments: {
            where: { status: "ACTIVE" },
            select: { batch: { select: { name: true } } },
            take: 1,
          },
        },
      },
      answers: {
        select: {
          questionId: true,
          selectedOptionIds: true,
          isCorrect: true,
          timeTakenSec: true,
        },
      },
      analysis: {
        select: {
          attempted: true,
          correct: true,
          incorrect: true,
          accuracy: true,
          timeTakenSec: true,
          maxMarks: true,
        },
      },
    },
  });

  const submitted = allAttempts.filter(
    (a) => a.status === "SUBMITTED" || a.status === "AUTO_SUBMITTED"
  );

  // Ordered question list from sections
  const orderedQuestions: Array<{
    questionNumber: number;
    questionId: string;
    subject: string;
    chapter: string;
    difficulty: string;
    marks: number;
    negMarks: number;
  }> = [];

  let qNum = 1;
  for (const sec of test.sections) {
    const secMarks = sec.marksPerQuestion ?? test.correctMarks;
    const secNeg = sec.negativeMarks ?? (test.negativeMarkingEnabled ? test.incorrectMarks : 0);
    for (const sq of sec.questions) {
      orderedQuestions.push({
        questionNumber: qNum++,
        questionId: sq.questionId,
        subject: sq.question.subject || sec.subject,
        chapter: sq.question.chapter || "General",
        difficulty: sq.question.difficulty,
        marks: sq.marksOverride ?? secMarks,
        negMarks: sq.negativeMarksOverride ?? secNeg,
      });
    }
  }

  const questionCount = orderedQuestions.length;
  const maxMarks = orderedQuestions.reduce((s, q) => s + q.marks, 0);

  const scores = submitted
    .map((a) => a.score)
    .filter((s): s is number => typeof s === "number");

  const avgMarks =
    scores.length > 0
      ? Number((scores.reduce((s, v) => s + v, 0) / scores.length).toFixed(2))
      : null;
  const highestMarks = scores.length > 0 ? Math.max(...scores) : null;
  const lowestMarks = scores.length > 0 ? Math.min(...scores) : null;
  const medianMarks = computeMedian(scores);

  const completionRate =
    allAttempts.length > 0
      ? Number(((submitted.length / allAttempts.length) * 100).toFixed(1))
      : null;

  // Map answers per question & per attempt
  const qMetaMap = new Map(orderedQuestions.map((q) => [q.questionId, q]));
  const questionStatsMap = new Map<
    string,
    {
      correct: number;
      incorrect: number;
      unattempted: number;
      optionCounts: Record<string, number>;
      wrongOptionCounts: Record<string, number>;
    }
  >();

  for (const q of orderedQuestions) {
    questionStatsMap.set(q.questionId, {
      correct: 0,
      incorrect: 0,
      unattempted: 0,
      optionCounts: {},
      wrongOptionCounts: {},
    });
  }

  // Subject & chapter accumulators across submitted attempts
  const subjectAgg = new Map<
    string,
    {
      questionCount: number;
      maxMarks: number;
      scoreSum: number;
      attemptedSum: number;
      correctSum: number;
      incorrectSum: number;
      unattemptedSum: number;
    }
  >();
  for (const q of orderedQuestions) {
    const entry = subjectAgg.get(q.subject) ?? {
      questionCount: 0,
      maxMarks: 0,
      scoreSum: 0,
      attemptedSum: 0,
      correctSum: 0,
      incorrectSum: 0,
      unattemptedSum: 0,
    };
    entry.questionCount += 1;
    entry.maxMarks += q.marks;
    subjectAgg.set(q.subject, entry);
  }

  let totalAttemptedAcrossStudents = 0;
  let totalAccuracySum = 0;
  let accuracyCount = 0;
  let totalTimeSum = 0;
  let timeCount = 0;

  const studentRows: StudentTestPerformanceRow[] = [];

  for (const att of submitted) {
    const ansMap = new Map(att.answers.map((a) => [a.questionId, a]));
    let attAttempted = 0;
    let attCorrect = 0;
    let attIncorrect = 0;
    let attScore = typeof att.score === "number" ? att.score : 0;
    let attTime = att.analysis?.timeTakenSec ?? 0;

    if (attTime === 0) {
      attTime = att.answers.reduce((s, a) => s + (a.timeTakenSec || 0), 0);
    }

    for (const q of orderedQuestions) {
      const qStat = questionStatsMap.get(q.questionId)!;
      const sAgg = subjectAgg.get(q.subject)!;
      const ans = ansMap.get(q.questionId);
      const selected = Array.isArray(ans?.selectedOptionIds)
        ? (ans!.selectedOptionIds as string[])
        : [];

      if (!ans || selected.length === 0) {
        qStat.unattempted += 1;
        sAgg.unattemptedSum += 1;
      } else {
        attAttempted += 1;
        sAgg.attemptedSum += 1;
        for (const opt of selected) {
          const key = String(opt);
          qStat.optionCounts[key] = (qStat.optionCounts[key] ?? 0) + 1;
        }
        if (ans.isCorrect === true) {
          attCorrect += 1;
          qStat.correct += 1;
          sAgg.correctSum += 1;
          sAgg.scoreSum += q.marks;
        } else if (ans.isCorrect === false) {
          attIncorrect += 1;
          qStat.incorrect += 1;
          sAgg.incorrectSum += 1;
          sAgg.scoreSum += q.negMarks;
          for (const opt of selected) {
            const key = String(opt);
            qStat.wrongOptionCounts[key] = (qStat.wrongOptionCounts[key] ?? 0) + 1;
          }
        }
      }
    }

    const attAccuracy =
      attAttempted > 0 ? Number(((attCorrect / attAttempted) * 100).toFixed(1)) : null;

    totalAttemptedAcrossStudents += attAttempted;
    if (attAccuracy !== null) {
      totalAccuracySum += attAccuracy;
      accuracyCount += 1;
    }
    if (attTime > 0) {
      totalTimeSum += attTime;
      timeCount += 1;
    }

    studentRows.push({
      rank: att.rank ?? 0,
      studentId: att.studentId,
      displayName: ctx.canViewStudentNames
        ? att.student.user.name
        : `Student ${att.student.studentIdCode}`,
      isAnonymized: !ctx.canViewStudentNames,
      batchName: att.student.batchEnrollments[0]?.batch.name ?? null,
      marks: Number(attScore.toFixed(2)),
      maxMarks,
      accuracy: attAccuracy,
      attempted: attAttempted,
      correct: attCorrect,
      incorrect: attIncorrect,
      timeTakenSec: attTime > 0 ? attTime : null,
      previousTestDelta: null,
    });
  }

  // Sort student rows by marks desc and assign rank if missing
  studentRows.sort((a, b) => b.marks - a.marks);
  studentRows.forEach((row, idx) => {
    if (!row.rank) row.rank = idx + 1;
  });

  // Subject analysis array
  const appeared = submitted.length;
  const subjectAnalysis: SubjectBreakdownItem[] = Array.from(subjectAgg.entries()).map(
    ([subject, agg]) => {
      const avgAcc =
        agg.attemptedSum > 0
          ? Number(((agg.correctSum / agg.attemptedSum) * 100).toFixed(1))
          : null;
      return {
        subject,
        questionCount: agg.questionCount,
        avgScore: appeared > 0 ? Number((agg.scoreSum / appeared).toFixed(2)) : null,
        maxMarks: agg.maxMarks,
        avgAccuracy: avgAcc,
        avgAttempted: appeared > 0 ? Number((agg.attemptedSum / appeared).toFixed(1)) : null,
        avgCorrect: appeared > 0 ? Number((agg.correctSum / appeared).toFixed(1)) : null,
        avgIncorrect: appeared > 0 ? Number((agg.incorrectSum / appeared).toFixed(1)) : null,
        avgUnattempted: appeared > 0 ? Number((agg.unattemptedSum / appeared).toFixed(1)) : null,
      };
    }
  );

  // Question analysis array
  const questionAnalysis: QuestionInsightItem[] = orderedQuestions.map((q) => {
    const st = questionStatsMap.get(q.questionId)!;
    const total = st.correct + st.incorrect + st.unattempted;
    const correctPct = total > 0 ? Number(((st.correct / total) * 100).toFixed(1)) : null;
    const incorrectPct = total > 0 ? Number(((st.incorrect / total) * 100).toFixed(1)) : null;
    const unattemptedPct = total > 0 ? Number(((st.unattempted / total) * 100).toFixed(1)) : null;

    let observedDifficulty: QuestionInsightItem["observedDifficulty"] = "INSUFFICIENT_DATA";
    if (total >= 3 && correctPct !== null) {
      if (correctPct >= 70) observedDifficulty = "EASY";
      else if (correctPct >= 40) observedDifficulty = "MODERATE";
      else observedDifficulty = "DIFFICULT";
    }

    let dominantWrongOption: { option: string; pct: number } | null = null;
    if (total > 0) {
      const wrongEntries = Object.entries(st.wrongOptionCounts).sort((a, b) => b[1] - a[1]);
      const topWrong = wrongEntries[0];
      if (topWrong && topWrong[1] / total >= 0.25) {
        dominantWrongOption = {
          option: topWrong[0],
          pct: Number(((topWrong[1] / total) * 100).toFixed(1)),
        };
      }
    }

    return {
      questionNumber: q.questionNumber,
      questionId: q.questionId,
      subject: q.subject,
      chapter: q.chapter,
      configuredDifficulty: q.difficulty,
      observedDifficulty,
      totalResponses: total,
      correctPct,
      incorrectPct,
      unattemptedPct,
      optionDistribution: st.optionCounts,
      dominantWrongOption,
    };
  });

  // Highlights
  const withResponses = questionAnalysis.filter((q) => q.totalResponses > 0);
  const mostDifficult = [...withResponses]
    .sort((a, b) => (a.correctPct ?? 100) - (b.correctPct ?? 100))
    .slice(0, 5);
  const easiest = [...withResponses]
    .sort((a, b) => (b.correctPct ?? 0) - (a.correctPct ?? 0))
    .slice(0, 5);
  const maxIncorrect = [...withResponses]
    .sort((a, b) => (b.incorrectPct ?? 0) - (a.incorrectPct ?? 0))
    .slice(0, 5);
  const maxUnattempted = [...withResponses]
    .sort((a, b) => (b.unattemptedPct ?? 0) - (a.unattemptedPct ?? 0))
    .slice(0, 5);
  const commonWrongOptionTraps = withResponses
    .filter((q) => q.dominantWrongOption !== null)
    .sort((a, b) => (b.dominantWrongOption?.pct ?? 0) - (a.dominantWrongOption?.pct ?? 0))
    .slice(0, 5);

  // Chapter analysis
  const chapterAgg = new Map<
    string,
    { subject: string; chapter: string; qCount: number; correct: number; attempted: number; scoreSum: number }
  >();
  for (const q of orderedQuestions) {
    const key = `${q.subject}::${q.chapter}`;
    const st = questionStatsMap.get(q.questionId)!;
    const entry = chapterAgg.get(key) ?? {
      subject: q.subject,
      chapter: q.chapter,
      qCount: 0,
      correct: 0,
      attempted: 0,
      scoreSum: 0,
    };
    entry.qCount += 1;
    entry.correct += st.correct;
    entry.attempted += st.correct + st.incorrect;
    entry.scoreSum += st.correct * q.marks + st.incorrect * q.negMarks;
    chapterAgg.set(key, entry);
  }

  const chapterAnalysis: ChapterInsightItem[] = Array.from(chapterAgg.values()).map((c) => {
    const avgAccuracy =
      c.attempted > 0 ? Number(((c.correct / c.attempted) * 100).toFixed(1)) : null;
    const avgScoreContribution =
      appeared > 0 ? Number((c.scoreSum / appeared).toFixed(2)) : null;
    let classification: ChapterInsightItem["classification"] = "INSUFFICIENT_DATA";
    if (avgAccuracy !== null) {
      if (avgAccuracy >= 70) classification = "STRONG";
      else if (avgAccuracy >= 45) classification = "MODERATE";
      else classification = "WEAK";
    }
    return {
      subject: c.subject,
      chapter: c.chapter,
      questionCount: c.qCount,
      avgAccuracy,
      avgScoreContribution,
      classification,
    };
  });

  // Optional Comparison
  let comparison: TestComparisonResult | null = null;
  if (options?.compareTestId && options.compareTestId !== testId) {
    const other = await getTestInsightsDetail(ctx, options.compareTestId, {
      batchId: options.batchId,
      studentClass: options.studentClass,
    });
    if (other) {
      const warnings: string[] = [];
      if (other.overview.maxMarks !== maxMarks) {
        warnings.push(
          `Maximum marks differ (${maxMarks} vs ${other.overview.maxMarks}). Direct score comparison is unreliable.`
        );
      }
      if (other.overview.questionCount !== questionCount) {
        warnings.push(
          `Question counts differ (${questionCount} vs ${other.overview.questionCount}).`
        );
      }
      if (
        other.overview.correctMarks !== test.correctMarks ||
        other.overview.incorrectMarks !== test.incorrectMarks
      ) {
        warnings.push("Marking schemes differ between the two tests.");
      }

      const otherSubjMap = new Map(other.subjectAnalysis.map((s) => [s.subject, s]));
      const subjectComparison = subjectAnalysis.map((s) => {
        const os = otherSubjMap.get(s.subject);
        const aAcc = s.avgAccuracy;
        const bAcc = os?.avgAccuracy ?? null;
        return {
          subject: s.subject,
          testAAccuracy: aAcc,
          testBAccuracy: bAcc,
          deltaAccuracy:
            aAcc !== null && bAcc !== null ? Number((aAcc - bAcc).toFixed(1)) : null,
        };
      });

      comparison = {
        comparable: warnings.length === 0,
        warnings,
        testA: {
          id: test.id,
          name: test.name,
          maxMarks,
          questionCount,
          avgMarks,
          avgAccuracy:
            accuracyCount > 0 ? Number((totalAccuracySum / accuracyCount).toFixed(1)) : null,
          appeared,
        },
        testB: {
          id: other.overview.testId,
          name: other.overview.name,
          maxMarks: other.overview.maxMarks,
          questionCount: other.overview.questionCount,
          avgMarks: other.overview.avgMarks,
          avgAccuracy: other.overview.avgAccuracy,
          appeared: other.overview.appeared,
        },
        subjectComparison,
      };
    }
  }

  void qMetaMap;

  return {
    overview: {
      testId: test.id,
      name: test.name,
      testDate: (test.openTime ?? test.createdAt).toISOString(),
      testSeriesName: test.testSeries?.name ?? null,
      totalRegistered,
      appeared,
      absent: totalRegistered !== null ? Math.max(0, totalRegistered - appeared) : null,
      completionRate,
      maxMarks,
      questionCount,
      correctMarks: test.correctMarks,
      incorrectMarks: test.incorrectMarks,
      avgMarks,
      highestMarks,
      lowestMarks,
      medianMarks,
      avgAccuracy:
        accuracyCount > 0 ? Number((totalAccuracySum / accuracyCount).toFixed(1)) : null,
      avgAttempted:
        appeared > 0 ? Number((totalAttemptedAcrossStudents / appeared).toFixed(1)) : null,
      avgTimeTakenSec: timeCount > 0 ? Math.round(totalTimeSum / timeCount) : null,
    },
    subjectAnalysis,
    questionAnalysis,
    highlights: {
      mostDifficult,
      easiest,
      maxIncorrect,
      maxUnattempted,
      commonWrongOptionTraps,
    },
    chapterAnalysis,
    studentPerformance: studentRows.slice(0, 100),
    comparison,
  };
}
