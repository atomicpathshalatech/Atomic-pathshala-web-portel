import fs from "fs";
import path from "path";
import crypto from "crypto";
import { PrismaClient, BoardExamMedium, BoardExamPaperCategory, BoardExamWorkflowStatus } from "@prisma/client";

const prisma = new PrismaClient();

function normalizeText(text?: string | null): string {
  if (!text) return "";
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function hashQuestion(textEn?: string | null, textHi?: string | null): string {
  const combined = `${normalizeText(textHi)}||${normalizeText(textEn)}`;
  return crypto.createHash("sha256").update(combined).digest("hex").slice(0, 32);
}

function mapMedium(lang?: string): BoardExamMedium {
  const l = (lang || "").toLowerCase();
  if (l === "hindi") return BoardExamMedium.HINDI;
  if (l === "english") return BoardExamMedium.ENGLISH;
  return BoardExamMedium.BILINGUAL;
}

function extractOptions(q: any): Array<{ label: string; textEn?: string; textHi?: string; orderIndex: number }> {
  const out: Array<{ label: string; textEn?: string; textHi?: string; orderIndex: number }> = [];
  if (Array.isArray(q.options)) {
    q.options.forEach((opt: any, idx: number) => {
      out.push({
        label: String(opt.label || String.fromCharCode(65 + idx)),
        textEn: opt.textEn ?? undefined,
        textHi: opt.textHi ?? undefined,
        orderIndex: idx,
      });
    });
    return out;
  }
  const labels = ["A", "B", "C", "D"];
  const hasObjEn = q.optionsEn && typeof q.optionsEn === "object";
  const hasObjHi = q.optionsHi && typeof q.optionsHi === "object";
  const hasObj = q.options && typeof q.options === "object" && !Array.isArray(q.options);
  if (hasObjEn || hasObjHi || hasObj) {
    labels.forEach((lbl, idx) => {
      const textEn = hasObjEn ? q.optionsEn[lbl] : undefined;
      const textHi = hasObjHi ? q.optionsHi[lbl] : hasObj ? q.options[lbl] : undefined;
      if (textEn !== undefined || textHi !== undefined) {
        out.push({ label: lbl, textEn, textHi, orderIndex: idx });
      }
    });
  }
  return out;
}

function parseDeclaredTotal(meta: any, sections: any[]): number {
  if (typeof meta?.declaredTotalQuestions === "string" && meta.declaredTotalQuestions.includes("=")) {
    const val = parseInt(meta.declaredTotalQuestions.split("=").pop()!.trim(), 10);
    if (!Number.isNaN(val)) return val;
  }
  return sections.reduce((sum, s) => sum + (s.totalQuestions || (s.questions || []).length), 0);
}

function canonicalSubjectCode(rawCode: string, subjectName: string): { code: string; name: string } {
  const nameLower = subjectName.toLowerCase();
  if (nameLower.includes("physics")) return { code: "117", name: "Physics" };
  if (nameLower.includes("chemistry")) return { code: "118", name: "Chemistry" };
  if (nameLower.includes("biology")) return { code: "119", name: "Biology" };
  if (nameLower.includes("math")) return { code: "121", name: "Mathematics" };
  if (nameLower.includes("english")) return { code: "105", name: "English (Compulsory)" };
  if (nameLower.includes("hindi")) return { code: "106", name: "Hindi (Compulsory)" };
  return { code: rawCode, name: subjectName };
}

async function ingestFolder(yearDir: string) {
  const fullDir = path.join(process.cwd(), "data", yearDir);
  if (!fs.existsSync(fullDir)) {
    console.log(`Skipping missing folder: ${fullDir}`);
    return;
  }
  const files = fs
    .readdirSync(fullDir)
    .filter((f) => f.endsWith(".json") && f !== "extraction-report.json")
    .sort();

  const board = await prisma.board.upsert({
    where: { code: "BIHAR_BOARD" },
    update: { name: "Bihar School Examination Board (BSEB)", shortName: "BSEB", state: "Bihar", isActive: true },
    create: { code: "BIHAR_BOARD", name: "Bihar School Examination Board (BSEB)", shortName: "BSEB", state: "Bihar", isActive: true },
  });

  const boardClass = await prisma.boardClass.upsert({
    where: { boardId_code: { boardId: board.id, code: "12th" } },
    update: { name: "Class 12" },
    create: { boardId: board.id, code: "12th", name: "Class 12" },
  });

  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(fullDir, file), "utf8"));
    const meta = raw.sourceMeta || {};
    const year = Number(meta.year);
    const medium = mapMedium(meta.language);
    const sections: any[] = raw.sections || [];
    const { code: subjCode, name: subjName } = canonicalSubjectCode(String(meta.subjectCode || file), String(meta.subject || file));

    const session = await prisma.academicSession.upsert({
      where: { boardId_year: { boardId: board.id, year } },
      update: { label: `${year} Annual Examination` },
      create: { boardId: board.id, year, label: `${year} Annual Examination` },
    });

    const subject = await prisma.boardSubject.upsert({
      where: { boardClassId_code: { boardClassId: boardClass.id, code: subjCode } },
      update: { name: subjName, fullMarks: Number(meta.fullMarks || 100), stream: meta.stream || null },
      create: {
        boardClassId: boardClass.id,
        code: subjCode,
        name: subjName,
        fullMarks: Number(meta.fullMarks || 100),
        stream: meta.stream || null,
      },
    });

    const declaredTotal = parseDeclaredTotal(meta, sections);
    const extractedTotal = sections.reduce((sum, s) => sum + (s.questions || []).length, 0);
    const missingCount = Math.max(0, declaredTotal - extractedTotal);
    const isReconciled = missingCount === 0;
    const setCode = meta.setCode || "A";

    const sourceDoc = await prisma.sourceDocument.create({
      data: {
        filename: String(meta.filename || file),
        totalPrintedPages: meta.totalPrintedPages ? Number(meta.totalPrintedPages) : null,
        pagesProvided: meta.pagesProvidedInScan ? Number(meta.pagesProvidedInScan) : null,
        missingPages: Array.isArray(meta.missingPages) ? meta.missingPages.map(Number) : [],
      },
    });

    const sectionsMeta = sections.map((s) => ({
      code: s.code,
      titleEn: s.titleEn || null,
      titleHi: s.titleHi || null,
      instructionEn: s.instructionEn || null,
      instructionHi: s.instructionHi || null,
      totalQuestions: s.totalQuestions || (s.questions || []).length,
      attemptRequired: s.attemptRequired || null,
      marksPerQuestion: s.marksPerQuestion || null,
      totalMarks: s.totalMarks || null,
    }));

    const isSentUp = String(meta.examination || "").toUpperCase().includes("SENT-UP");
    const title = `BSEB Class 12 ${subjName} (${year}${isSentUp ? " Sent-Up" : ""}) — Set ${setCode}`;

    const sourcePaper = await prisma.sourcePaper.upsert({
      where: {
        boardId_boardClassId_boardSubjectId_year_paperCategory_setCode: {
          boardId: board.id,
          boardClassId: boardClass.id,
          boardSubjectId: subject.id,
          year,
          paperCategory: BoardExamPaperCategory.PYQ,
          setCode,
        },
      },
      update: {
        sessionId: session.id,
        sourceDocumentId: sourceDoc.id,
        title,
        examination: String(meta.examination || `INTERMEDIATE EXAMINATION-${year} (ANNUAL)`),
        bookletCode: meta.bookletCode ? String(meta.bookletCode) : null,
        subjectCode: String(meta.subjectCode || subjCode),
        medium,
        fullMarks: Number(meta.fullMarks || 100),
        timeAllowed: String(meta.timeAllowed || "3 Hours 15 Minutes"),
        declaredTotalQuestions: declaredTotal,
        extractedTotalQuestions: extractedTotal,
        missingQuestionsCount: missingCount,
        isReconciled,
        answerKeyAvailable: Boolean(meta.answerKeyAvailable),
        workflowStatus: isReconciled ? BoardExamWorkflowStatus.EXTRACTION_COMPLETED : BoardExamWorkflowStatus.SOURCE_UPLOADED,
        isPublished: isReconciled,
        publishedAt: isReconciled ? new Date() : null,
        instructionsJson: raw.instructions || [],
        sectionsMetaJson: sectionsMeta,
        notes: Array.isArray(meta.notes) ? meta.notes : [],
      },
      create: {
        boardId: board.id,
        sessionId: session.id,
        boardClassId: boardClass.id,
        boardSubjectId: subject.id,
        sourceDocumentId: sourceDoc.id,
        paperCategory: BoardExamPaperCategory.PYQ,
        title,
        examination: String(meta.examination || `INTERMEDIATE EXAMINATION-${year} (ANNUAL)`),
        year,
        setCode,
        bookletCode: meta.bookletCode ? String(meta.bookletCode) : null,
        subjectCode: String(meta.subjectCode || subjCode),
        medium,
        fullMarks: Number(meta.fullMarks || 100),
        timeAllowed: String(meta.timeAllowed || "3 Hours 15 Minutes"),
        declaredTotalQuestions: declaredTotal,
        extractedTotalQuestions: extractedTotal,
        missingQuestionsCount: missingCount,
        isReconciled,
        answerKeyAvailable: Boolean(meta.answerKeyAvailable),
        workflowStatus: isReconciled ? BoardExamWorkflowStatus.EXTRACTION_COMPLETED : BoardExamWorkflowStatus.SOURCE_UPLOADED,
        isPublished: isReconciled,
        publishedAt: isReconciled ? new Date() : null,
        instructionsJson: raw.instructions || [],
        sectionsMetaJson: sectionsMeta,
        notes: Array.isArray(meta.notes) ? meta.notes : [],
      },
    });

    await prisma.previousYearPaper.upsert({
      where: { sourcePaperId: sourcePaper.id },
      update: {
        boardId: board.id,
        sessionId: session.id,
        boardClassId: boardClass.id,
        boardSubjectId: subject.id,
        year,
        setCode,
        medium,
        isPublished: isReconciled,
      },
      create: {
        boardId: board.id,
        sessionId: session.id,
        boardClassId: boardClass.id,
        boardSubjectId: subject.id,
        sourcePaperId: sourcePaper.id,
        year,
        setCode,
        medium,
        isPublished: isReconciled,
      },
    });

    // Clear and re-insert questions for idempotency
    await prisma.boardExamQuestion.deleteMany({ where: { sourcePaperId: sourcePaper.id } });

    for (const sec of sections) {
      for (const q of sec.questions || []) {
        const opts = extractOptions(q);
        const createdQ = await prisma.boardExamQuestion.create({
          data: {
            sourcePaperId: sourcePaper.id,
            sectionCode: sec.code,
            sectionTitle: sec.titleEn || sec.titleHi || sec.code,
            questionNumber: Number(q.questionNumber),
            questionType: String(q.type || "MCQ"),
            marks: Number(q.marks || 1),
            marksBreakdown: q.marksBreakdown ? String(q.marksBreakdown) : null,
            attemptRequired: q.attemptRequired ? Number(q.attemptRequired) : null,
            sourcePage: q.sourcePage ? Number(q.sourcePage) : null,
            originalLanguage: medium,
            textEn: q.textEn ?? null,
            textHi: q.textHi ?? null,
            passageEn: q.passageEn ?? null,
            passageHi: q.passageHi ?? null,
            orAlternativeJson: q.orAlternative ?? undefined,
            subPartsJson: q.subParts ?? undefined,
            choicesJson: q.choices ?? undefined,
            matchListAJson: q.matchListA ?? undefined,
            matchListBJson: q.matchListB ?? undefined,
            hasDiagram: Boolean(q.hasDiagram),
            diagramDescription: q.diagramDescription ?? null,
            flags: Array.isArray(q.flags) ? q.flags : [],
            normalizedHash: hashQuestion(q.textEn, q.textHi),
          },
        });

        if (opts.length > 0) {
          await prisma.boardExamQuestionOption.createMany({
            data: opts.map((o) => ({
              questionId: createdQ.id,
              label: o.label,
              textEn: o.textEn ?? null,
              textHi: o.textHi ?? null,
              orderIndex: o.orderIndex,
            })),
          });
        }
      }
    }

    await prisma.boardExamAuditLog.create({
      data: {
        sourcePaperId: sourcePaper.id,
        action: "INGESTED_FROM_JSON",
        detailsJson: {
          file,
          year,
          declaredTotal,
          extractedTotal,
          missingCount,
          isReconciled,
        },
      },
    });

    console.log(`Ingested ${year} ${subjName} (Set ${setCode}): ${extractedTotal}/${declaredTotal} Qs | published=${isReconciled}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const folders = args.length > 0 ? args : ["bseb-2026", "bseb-2025", "bseb-2024", "bseb-2023", "bseb-2022"];
  for (const folder of folders) {
    await ingestFolder(folder);
  }
  const totalPapers = await prisma.sourcePaper.count();
  const totalQuestions = await prisma.boardExamQuestion.count();
  const publishedPyqs = await prisma.previousYearPaper.count({ where: { isPublished: true } });
  console.log(`\nSummary: ${totalPapers} source papers, ${totalQuestions} questions, ${publishedPyqs} published PYQs.`);
}

main()
  .catch((err) => {
    console.error("Ingestion failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
