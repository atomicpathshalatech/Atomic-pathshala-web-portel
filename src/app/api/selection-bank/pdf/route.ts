import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { renderHtmlPdf } from "@/lib/pdf/html-to-pdf";
import {
  buildSelectionBankPdfHtml,
  type PdfContentMode,
  type PdfLanguageMode,
  type PdfOrderingMode,
} from "@/lib/selection-bank/selection-bank-pdf";

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const canRead = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
  if (!canRead) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const subjectId = req.nextUrl.searchParams.get("subjectId");
  const chapterId = req.nextUrl.searchParams.get("chapterId");
  const chapterIdsParam = req.nextUrl.searchParams.get("chapterIds");
  const topicIdsParam = req.nextUrl.searchParams.get("topicIds");
  const entryIdsParam = req.nextUrl.searchParams.get("entryIds");
  const language = (req.nextUrl.searchParams.get("language") || "BOTH") as PdfLanguageMode;
  const mode = (req.nextUrl.searchParams.get("mode") || "questions_answers") as PdfContentMode;
  const ordering = (req.nextUrl.searchParams.get("ordering") || "ORIGINAL") as PdfOrderingMode;
  const includeReferences = req.nextUrl.searchParams.get("includeReferences") !== "false";
  const includeUnverified = req.nextUrl.searchParams.get("includeUnverified") === "true";
  const preview = req.nextUrl.searchParams.get("preview");

  if (!subjectId && !chapterId && !chapterIdsParam) {
    return NextResponse.json({ error: "subjectId or chapterId is required" }, { status: 400 });
  }

  const chapterIds = chapterIdsParam
    ? chapterIdsParam.split(",").map((s) => s.trim()).filter(Boolean)
    : chapterId
    ? [chapterId]
    : null;

  const topicIds = topicIdsParam
    ? topicIdsParam.split(",").map((s) => s.trim()).filter(Boolean)
    : null;

  const entryIds = entryIdsParam
    ? entryIdsParam.split(",").map((s) => s.trim()).filter(Boolean)
    : null;

  let resolvedSubjectId = subjectId || "";
  let subjectName = "Selection Bank";
  let subjectNameHindi: string | null = null;

  const chapterWhere: any = { isActive: true };
  if (chapterIds && chapterIds.length > 0) {
    chapterWhere.id = { in: chapterIds };
  } else if (subjectId) {
    chapterWhere.subjectId = subjectId;
  }

  const chaptersRaw = await prisma.selectionBankChapter.findMany({
    where: chapterWhere,
    orderBy: [{ order: "asc" }, { chapterNumber: "asc" }],
    include: {
      subject: true,
      topics: {
        where: {
          isActive: true,
          ...(topicIds && topicIds.length > 0 ? { id: { in: topicIds } } : {}),
        },
        orderBy: [{ order: "asc" }, { title: "asc" }],
        include: {
          questions: {
            where: {
              ...(includeUnverified ? {} : { verificationStatus: "VERIFIED" }),
              ...(entryIds && entryIds.length > 0 ? { id: { in: entryIds } } : {}),
            },
            orderBy: [{ order: "asc" }, { createdAt: "asc" }],
            include: {
              question: {
                include: {
                  translations: true,
                },
              },
            },
          },
        },
      },
    },
  });

  const firstChapter = chaptersRaw[0];
  if (firstChapter?.subject) {
    resolvedSubjectId = firstChapter.subject.id;
    subjectName = firstChapter.subject.name;
    subjectNameHindi = firstChapter.subject.nameHindi;
  } else if (subjectId) {
    const subj = await prisma.selectionBankSubject.findUnique({ where: { id: subjectId } });
    if (subj) {
      resolvedSubjectId = subj.id;
      subjectName = subj.name;
      subjectNameHindi = subj.nameHindi;
    }
  }

  // Apply ordering strictly within each topic (never mixing topics)
  const chapters = chaptersRaw.map((ch) => ({
    ...ch,
    topics: ch.topics.map((t) => {
      let orderedQs = [...t.questions];
      if (ordering === "QUESTION_ID") {
        orderedQs.sort((a, b) =>
          (a.question.questionCode || a.questionId).localeCompare(
            b.question.questionCode || b.questionId
          )
        );
      } else if (ordering === "RANDOM_WITHIN_TOPIC") {
        orderedQs = shuffleArray(orderedQs);
      }
      return { ...t, questions: orderedQs };
    }),
  }));

  const allQuestions = chapters.flatMap((c) => c.topics.flatMap((t) => t.questions));
  const verifiedCount = allQuestions.filter((q) => q.verificationStatus === "VERIFIED").length;
  const activeTopics = chapters.flatMap((c) => c.topics).filter((t) => t.questions.length > 0);

  if (preview === "stats") {
    return NextResponse.json({
      success: true,
      stats: {
        subjectName,
        chapterCount: chapters.length,
        chapterNames: chapters.map((c) => c.title),
        topicCount: activeTopics.length,
        topicNames: activeTopics.map((t) => t.title),
        totalQuestions: allQuestions.length,
        verifiedCount,
        language,
        mode,
        ordering,
        includeReferences,
        includeUnverified,
      },
    });
  }

  const built = buildSelectionBankPdfHtml({
    subjectName,
    subjectNameHindi,
    chapters,
    language,
    mode,
    includeReferences,
  });

  if (preview === "html") {
    return new NextResponse(built.html, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  const pdfBuffer = await renderHtmlPdf(built.html, { timeoutMs: 90_000 });

  // Record PDF Generation History
  if (resolvedSubjectId) {
    await prisma.selectionBankPdfHistory.create({
      data: {
        pdfName: built.fileName,
        subjectId: resolvedSubjectId,
        subjectName,
        chapterIds: chapters.map((c) => c.id),
        chapterNames: chapters.map((c) => c.title).join(", ") || "All Chapters",
        topicIds: activeTopics.map((t) => t.id),
        topicNames: activeTopics.map((t) => t.title).join(", ") || "All Topics",
        questionCount: allQuestions.length,
        language,
        contentMode: mode,
        includeReferences,
        includeUnverified,
        orderingMode: ordering,
        configJson: {
          subjectId: resolvedSubjectId,
          chapterIds: chapters.map((c) => c.id),
          topicIds: topicIds || [],
          language,
          mode,
          ordering,
          includeReferences,
          includeUnverified,
        },
        generatedById: session.user.id,
        generatedByName: session.user.name || session.user.email || "Team",
      },
    });
  }

  return new NextResponse(new Uint8Array(pdfBuffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${built.fileName}"; filename*=UTF-8''${encodeURIComponent(built.fileName)}`,
    },
  });
}
