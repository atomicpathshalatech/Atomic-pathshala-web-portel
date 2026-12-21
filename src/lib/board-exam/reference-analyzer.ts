import { prisma } from "@/lib/db";
import { BoardExamPaperCategory } from "@prisma/client";

export interface ReferenceCounts {
  previousYearPapers: number;
  officialSamplePapers: number;
  officialModelPapers: number;
  syllabusDocuments: number;
  markingSchemes: number;
  blueprints: number;
}

export interface ReferenceAnalysisSummary {
  boardCode: string;
  boardName: string;
  className: string;
  subject: string;
  upcomingSessionLabel: string;
  counts: ReferenceCounts;
  availableYears: number[];
  totalReferenceQuestions: number;
  missingReferences: string[];
  warnings: string[];
  blueprint: {
    found: boolean;
    source: string;
    fullMarks: number;
    timeAllowed: string;
    sections: Array<{
      code: string;
      titleEn?: string | null;
      titleHi?: string | null;
      totalQuestions: number;
      attemptRequired?: number | null;
      marksPerQuestion?: number | null;
      totalMarks?: number | null;
    }>;
  };
  sampleQuestionThemes: string[];
}

function normalizeSubjectSearch(subject: string): string {
  const s = subject.trim().toLowerCase();
  if (s.includes("math")) return "math";
  if (s.includes("phys")) return "phys";
  if (s.includes("chem")) return "chem";
  if (s.includes("bio")) return "bio";
  if (s.includes("eng")) return "eng";
  if (s.includes("hin")) return "hin";
  if (s.includes("social")) return "social";
  if (s.includes("science")) return "science";
  return s;
}

export async function analyzeBoardReferences(params: {
  boardCode: string;
  boardLabel: string;
  className: string;
  subject: string;
}): Promise<ReferenceAnalysisSummary> {
  const { boardCode, boardLabel, className, subject } = params;
  const subjTerm = normalizeSubjectSearch(subject);

  const board = await prisma.board.findFirst({
    where: { code: boardCode },
    select: { id: true, name: true },
  });

  const nowYear = new Date().getFullYear();
  const upcomingSessionLabel = `${nowYear + 1} Examination Session`;

  if (!board) {
    return {
      boardCode,
      boardName: boardLabel,
      className,
      subject,
      upcomingSessionLabel,
      counts: {
        previousYearPapers: 0,
        officialSamplePapers: 0,
        officialModelPapers: 0,
        syllabusDocuments: 0,
        markingSchemes: 0,
        blueprints: 0,
      },
      availableYears: [],
      totalReferenceQuestions: 0,
      missingReferences: [
        "Previous-Year Board Papers",
        "Official Sample Papers",
        "Official Model Papers",
        "Complete Syllabus",
        "Official Marking Schemes",
        "Examination Blueprints",
      ],
      warnings: [
        `No uploaded reference documents found in database for ${boardLabel} (${className} ${subject}). AI will use standard board pattern guidelines and label priority estimates as AI-estimated.`,
      ],
      blueprint: {
        found: false,
        source: "Board pattern guidelines (no verified DB blueprint uploaded)",
        fullMarks: 70,
        timeAllowed: "3 Hours 15 Minutes",
        sections: [],
      },
      sampleQuestionThemes: [],
    };
  }

  const [sourcePapers, syllabi, activeSession] = await Promise.all([
    prisma.sourcePaper.findMany({
      where: {
        boardId: board.id,
        boardClass: { code: className },
        boardSubject: { name: { contains: subjTerm, mode: "insensitive" } },
      },
      orderBy: { year: "desc" },
      include: {
        _count: { select: { questions: true } },
      },
    }),
    prisma.boardSyllabus.findMany({
      where: {
        boardId: board.id,
        boardClass: { code: className },
        boardSubject: { name: { contains: subjTerm, mode: "insensitive" } },
      },
      include: {
        chapters: { select: { title: true, weightageMarks: true } },
      },
    }),
    prisma.academicSession.findFirst({
      where: { boardId: board.id, isActive: true },
      orderBy: { year: "desc" },
    }),
  ]);

  const pyqPapers = sourcePapers.filter((p) => p.paperCategory === BoardExamPaperCategory.PYQ);
  const samplePapers = sourcePapers.filter((p) => p.paperCategory === BoardExamPaperCategory.SAMPLE_PAPER);
  const modelPapers = sourcePapers.filter(
    (p) =>
      p.paperCategory === BoardExamPaperCategory.MODEL_PAPER_2027 ||
      p.paperCategory === BoardExamPaperCategory.EXPECTED_PAPER_2027
  );
  const markingSchemes = sourcePapers.filter((p) => p.answerKeyAvailable).length;

  const reconciledLatest = sourcePapers.find((p) => p.isReconciled && Array.isArray(p.sectionsMetaJson));
  const syllabusWithPattern = syllabi.find((s) => s.examPatternJson && s.isActive);

  let blueprintSections: ReferenceAnalysisSummary["blueprint"]["sections"] = [];
  let blueprintFound = false;
  let blueprintSource = "No verified DB blueprint found";
  let fullMarks = reconciledLatest?.fullMarks ?? 70;
  let timeAllowed = reconciledLatest?.timeAllowed ?? "3 Hours 15 Minutes";

  if (syllabusWithPattern && Array.isArray((syllabusWithPattern.examPatternJson as any)?.sections)) {
    blueprintFound = true;
    blueprintSource = "Official Board Syllabus Blueprint";
    blueprintSections = (syllabusWithPattern.examPatternJson as any).sections;
  } else if (reconciledLatest && Array.isArray(reconciledLatest.sectionsMetaJson)) {
    blueprintFound = true;
    blueprintSource = `Verified ${reconciledLatest.year} ${boardCode} Paper (${reconciledLatest.title})`;
    blueprintSections = (reconciledLatest.sectionsMetaJson as any[]).map((s) => ({
      code: s.code,
      titleEn: s.titleEn ?? null,
      titleHi: s.titleHi ?? null,
      totalQuestions: Number(s.totalQuestions || 0),
      attemptRequired: s.attemptRequired ?? null,
      marksPerQuestion: s.marksPerQuestion ?? null,
      totalMarks: s.totalMarks ?? null,
    }));
  }

  const availableYears = Array.from(new Set(sourcePapers.map((p) => p.year))).sort((a, b) => b - a);
  const totalReferenceQuestions = sourcePapers.reduce((acc, p) => acc + p._count.questions, 0);

  // Pull representative question stems across all available years for trend context
  const paperIds = sourcePapers.map((p) => p.id);
  const sampleQuestions =
    paperIds.length > 0
      ? await prisma.boardExamQuestion.findMany({
          where: { sourcePaperId: { in: paperIds } },
          take: 45,
          orderBy: [{ questionNumber: "asc" }],
          select: {
            questionNumber: true,
            sectionCode: true,
            marks: true,
            textEn: true,
            textHi: true,
            sourcePaper: { select: { year: true } },
          },
        })
      : [];

  const sampleQuestionThemes = sampleQuestions
    .map((q) => {
      const stem = (q.textEn || q.textHi || "").replace(/\s+/g, " ").trim().slice(0, 140);
      return stem ? `[${q.sourcePaper.year} | ${q.sectionCode} | ${q.marks}M] ${stem}` : "";
    })
    .filter(Boolean);

  const counts: ReferenceCounts = {
    previousYearPapers: pyqPapers.length,
    officialSamplePapers: samplePapers.length,
    officialModelPapers: modelPapers.length,
    syllabusDocuments: syllabi.length,
    markingSchemes,
    blueprints: blueprintFound ? 1 : 0,
  };

  const missingReferences: string[] = [];
  if (counts.previousYearPapers === 0) missingReferences.push("Previous-Year Board Papers");
  if (counts.officialSamplePapers === 0) missingReferences.push("Official Sample Papers");
  if (counts.officialModelPapers === 0) missingReferences.push("Official Model Papers");
  if (counts.syllabusDocuments === 0) missingReferences.push("Complete Syllabus");
  if (counts.markingSchemes === 0) missingReferences.push("Official Marking Schemes");
  if (counts.blueprints === 0) missingReferences.push("Examination Blueprints");

  const warnings: string[] = [];
  if (missingReferences.length > 0) {
    warnings.push(
      `Missing or not yet uploaded in DB: ${missingReferences.join(", ")}. Analysis relies only on available verified records.`
    );
  }
  const incompletePapers = sourcePapers.filter((p) => !p.isReconciled);
  if (incompletePapers.length > 0) {
    warnings.push(
      `${incompletePapers.length} reference paper(s) have incomplete page scans (${incompletePapers
        .map((p) => p.title)
        .join(", ")}) and are flagged.`
    );
  }

  return {
    boardCode,
    boardName: board.name,
    className,
    subject,
    upcomingSessionLabel: activeSession ? `${Math.max(activeSession.year + 1, nowYear + 1)} Examination Session` : upcomingSessionLabel,
    counts,
    availableYears,
    totalReferenceQuestions,
    missingReferences,
    warnings,
    blueprint: {
      found: blueprintFound,
      source: blueprintSource,
      fullMarks,
      timeAllowed,
      sections: blueprintSections,
    },
    sampleQuestionThemes,
  };
}
