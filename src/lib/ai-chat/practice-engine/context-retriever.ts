import { prisma } from "@/lib/db";
import type { TopicContext } from "./types";

function cleanChapterQuery(raw: string): string {
  return raw
    .replace(/\((?:class|cl)\s*\d+\)/gi, "")
    .replace(/^(?:chapter|ch)\s*[-:.]?\s*\d+\s*[-:.]?\s*/i, "")
    .trim();
}

/**
 * Evenly samples up to `limit` items from an array so we cover the full
 * uploaded NCERT PDF chapter instead of only the first 4 intro pages.
 */
function spreadSample<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  const out: T[] = [];
  const step = (items.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i++) {
    out.push(items[Math.round(i * step)]!);
  }
  return out;
}

/**
 * Retrieves real NCERT page excerpts from uploaded NcertDocument / NcertPage
 * PDFs, verified PYQ metadata, and taxonomy nodes from PostgreSQL.
 * Especially prioritizes uploaded Biology & Chemistry NCERT PDFs.
 */
export async function retrieveTopicContext(opts: {
  subject: string;
  topic?: string;
}): Promise<TopicContext> {
  const rawTopic = opts.topic?.trim() || "";
  const [rawChapter, rawSubTopic] = rawTopic.split(/\s*-\s*/).map((s) => s.trim());
  const chapterPart = cleanChapterQuery(rawChapter || "");
  const subTopicPart = rawSubTopic?.trim() || "";
  const searchTerms = [subTopicPart, chapterPart, rawTopic].filter(
    (t): t is string => Boolean(t && t.length >= 3)
  );

  const ncertExcerpts: TopicContext["ncertExcerpts"] = [];
  const hindiNcertTerms: string[] = [];
  const pyqReferences: TopicContext["pyqReferences"] = [];
  const matchedTopicNames: string[] = [];

  try {
    // 1. Query uploaded NcertPage excerpts (ENGLISH primary, across the full chapter)
    const pages = await prisma.ncertPage.findMany({
      where: {
        extractedText: { not: "" },
        document: {
          language: "ENGLISH",
          academicSubject: {
            name: { contains: opts.subject, mode: "insensitive" },
          },
          ...(chapterPart
            ? {
                academicChapter: {
                  title: { contains: chapterPart.slice(0, 40), mode: "insensitive" },
                },
              }
            : {}),
        },
      },
      select: {
        pageNumber: true,
        extractedText: true,
        document: {
          select: {
            fileName: true,
            academicClass: { select: { numericValue: true } },
            academicChapter: { select: { title: true } },
          },
        },
      },
      orderBy: { pageNumber: "asc" },
      take: 40,
    });

    const richPages = pages.filter((p) => (p.extractedText || "").trim().length >= 120);
    const subMatched = subTopicPart
      ? richPages.filter((p) =>
          p.extractedText.toLowerCase().includes(subTopicPart.toLowerCase())
        )
      : [];
    const selectedPages = spreadSample(
      subMatched.length >= 2 ? subMatched : richPages,
      6
    );

    for (const p of selectedPages) {
      const text = (p.extractedText || "").replace(/\s+/g, " ").trim();
      const cls = p.document.academicClass?.numericValue;
      const chTitle = p.document.academicChapter?.title || p.document.fileName || opts.subject;
      ncertExcerpts.push({
        documentName: cls ? `NCERT Class ${cls} ${opts.subject} · ${chTitle}` : chTitle,
        pageNumber: p.pageNumber,
        excerpt: text.slice(0, 900),
        language: "ENGLISH",
      });
    }

    // 2. If Hindi NCERT PDF is also uploaded for this chapter, grab a sample for scientific terminology
    if (chapterPart) {
      const hiPages = await prisma.ncertPage.findMany({
        where: {
          extractedText: { not: "" },
          document: {
            language: "HINDI",
            academicSubject: { name: { contains: opts.subject, mode: "insensitive" } },
            academicChapter: {
              title: { contains: chapterPart.slice(0, 40), mode: "insensitive" },
            },
          },
        },
        select: { pageNumber: true, extractedText: true },
        orderBy: { pageNumber: "asc" },
        take: 10,
      });
      const hiSample = spreadSample(
        hiPages.filter((p) => (p.extractedText || "").trim().length >= 80),
        2
      );
      for (const hp of hiSample) {
        hindiNcertTerms.push(
          `[Hindi NCERT Page ${hp.pageNumber}]: ${hp.extractedText.replace(/\s+/g, " ").trim().slice(0, 350)}`
        );
      }
    }
  } catch (err) {
    console.warn("[ContextRetriever] NCERT lookup warning:", err);
  }

  try {
    // 3. Query verified PyqOccurrence records
    const pyqs = await prisma.pyqOccurrence.findMany({
      where: {
        question: {
          subject: { contains: opts.subject, mode: "insensitive" },
          ...(chapterPart
            ? {
                OR: [
                  { chapter: { contains: chapterPart.slice(0, 40), mode: "insensitive" } },
                  { topic: { contains: chapterPart.slice(0, 40), mode: "insensitive" } },
                ],
              }
            : {}),
        },
      },
      select: {
        year: true,
        exam: { select: { name: true } },
        question: { select: { chapter: true, topic: true } },
      },
      orderBy: { year: "desc" },
      take: 6,
    });

    for (const row of pyqs) {
      if (row.year == null) continue;
      pyqReferences.push({
        exam: row.exam.name,
        year: row.year,
        chapter: row.question.chapter || chapterPart || opts.subject,
        topic: row.question.topic || subTopicPart || chapterPart || opts.subject,
      });
    }
  } catch (err) {
    console.warn("[ContextRetriever] PYQ lookup warning:", err);
  }

  try {
    // 4. Query AcademicTopic taxonomy
    if (searchTerms.length > 0) {
      const topics = await prisma.academicTopic.findMany({
        where: {
          OR: searchTerms.map((term) => ({
            title: { contains: term.slice(0, 40), mode: "insensitive" },
          })),
        },
        select: { title: true },
        take: 5,
      });
      for (const t of topics) matchedTopicNames.push(t.title);
    }
  } catch (err) {
    console.warn("[ContextRetriever] Taxonomy lookup warning:", err);
  }

  return {
    subject: opts.subject,
    chapter: chapterPart || undefined,
    topic: subTopicPart || chapterPart || undefined,
    ncertExcerpts,
    hindiNcertTerms,
    pyqReferences,
    hasVerifiedPyq: pyqReferences.length > 0,
    matchedTopicNames,
  };
}
