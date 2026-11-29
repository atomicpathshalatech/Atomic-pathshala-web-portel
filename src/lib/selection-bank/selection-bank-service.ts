import { prisma } from "@/lib/db";
import { slugifySubject } from "./constants";

const DEFAULT_SUBJECTS = [
  { name: "Physics", nameHindi: "भौतिक विज्ञान", slug: "physics", order: 1, isSystem: true },
  { name: "Chemistry", nameHindi: "रसायन विज्ञान", slug: "chemistry", order: 2, isSystem: true },
  { name: "Biology", nameHindi: "जीव विज्ञान", slug: "biology", order: 3, isSystem: true },
];

export async function ensureDefaultSubjects() {
  for (const subj of DEFAULT_SUBJECTS) {
    await prisma.selectionBankSubject.upsert({
      where: { slug: subj.slug },
      update: {},
      create: subj,
    });
  }
}

export async function listSubjectsWithStats(includeDisabled = false) {
  await ensureDefaultSubjects();
  const subjects = await prisma.selectionBankSubject.findMany({
    where: includeDisabled ? {} : { isActive: true },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    include: {
      chapters: {
        where: { isActive: true },
        select: {
          id: true,
          _count: { select: { topics: true } },
          questions: {
            select: { verificationStatus: true },
          },
        },
      },
    },
  });

  return subjects.map((s) => {
    const chapterCount = s.chapters.length;
    const topicCount = s.chapters.reduce((acc, c) => acc + c._count.topics, 0);
    const allQs = s.chapters.flatMap((c) => c.questions);
    const questionCount = allQs.length;
    const verifiedCount = allQs.filter((q) => q.verificationStatus === "VERIFIED").length;
    const pendingOrDraftCount = allQs.filter(
      (q) => q.verificationStatus === "DRAFT" || q.verificationStatus === "PENDING_VERIFICATION"
    ).length;
    return {
      id: s.id,
      name: s.name,
      nameHindi: s.nameHindi,
      slug: s.slug,
      order: s.order,
      isSystem: s.isSystem,
      isActive: s.isActive,
      chapterCount,
      topicCount,
      questionCount,
      verifiedCount,
      pendingOrDraftCount,
    };
  });
}

export async function createSubject(input: {
  name: string;
  nameHindi?: string;
  order?: number;
  createdById?: string;
}) {
  const name = input.name.trim();
  if (!name) throw new Error("Subject name is required");
  const slug = slugifySubject(name);
  const existing = await prisma.selectionBankSubject.findFirst({
    where: { OR: [{ slug }, { name: { equals: name, mode: "insensitive" } }] },
  });
  if (existing) throw new Error(`Subject "${existing.name}" already exists`);

  const maxOrder = await prisma.selectionBankSubject.aggregate({ _max: { order: true } });
  return prisma.selectionBankSubject.create({
    data: {
      name,
      nameHindi: input.nameHindi?.trim() || null,
      slug,
      order: input.order ?? (maxOrder._max.order ?? 0) + 1,
      isSystem: false,
      createdById: input.createdById || null,
    },
  });
}

export async function listAcademicChaptersForSubject(subjectName: string) {
  const chapters = await prisma.academicChapter.findMany({
    where: {
      isActive: true,
      subject: {
        name: { equals: subjectName, mode: "insensitive" },
      },
    },
    orderBy: [{ chapterNumber: "asc" }, { displayOrder: "asc" }],
    include: {
      subject: {
        select: {
          name: true,
          academicClass: { select: { name: true } },
        },
      },
      topics: {
        where: { isActive: true },
        orderBy: [{ displayOrder: "asc" }, { topicNumber: "asc" }],
        select: {
          id: true,
          topicNumber: true,
          title: true,
          titleHindi: true,
          displayOrder: true,
        },
      },
    },
  });

  return chapters.map((c) => ({
    id: c.id,
    title: c.title,
    titleHindi: c.titleHindi,
    chapterNumber: c.chapterNumber,
    classLevel: c.subject?.academicClass?.name || null,
    topics: c.topics,
  }));
}

export async function listChaptersBySubject(subjectId: string) {
  const chapters = await prisma.selectionBankChapter.findMany({
    where: { subjectId, isActive: true },
    orderBy: [{ order: "asc" }, { chapterNumber: "asc" }, { title: "asc" }],
    include: {
      _count: { select: { topics: true, questions: true } },
      questions: {
        select: { verificationStatus: true },
      },
    },
  });

  return chapters.map((c) => {
    const verifiedCount = c.questions.filter((q) => q.verificationStatus === "VERIFIED").length;
    const pendingCount = c.questions.filter((q) => q.verificationStatus === "PENDING_VERIFICATION").length;
    const draftCount = c.questions.filter((q) => q.verificationStatus === "DRAFT").length;
    return {
      id: c.id,
      subjectId: c.subjectId,
      title: c.title,
      titleHindi: c.titleHindi,
      chapterNumber: c.chapterNumber,
      order: c.order,
      ncertReference: c.ncertReference,
      classLevel: c.classLevel,
      academicChapterId: c.academicChapterId,
      isCustom: c.isCustom,
      topicCount: c._count.topics,
      questionCount: c._count.questions,
      verifiedCount,
      pendingCount,
      draftCount,
    };
  });
}

export async function createOrImportChapter(input: {
  subjectId: string;
  title: string;
  titleHindi?: string;
  chapterNumber?: number;
  order?: number;
  ncertReference?: string;
  classLevel?: string;
  academicChapterId?: string;
  isCustom?: boolean;
  importAcademicTopics?: boolean;
  createdById?: string;
}) {
  const title = input.title.trim();
  if (!title) throw new Error("Chapter title is required");

  const existing = await prisma.selectionBankChapter.findUnique({
    where: { subjectId_title: { subjectId: input.subjectId, title } },
  });
  if (existing) throw new Error(`Chapter "${title}" already exists in this subject`);

  const maxOrder = await prisma.selectionBankChapter.aggregate({
    where: { subjectId: input.subjectId },
    _max: { order: true, chapterNumber: true },
  });

  const chapter = await prisma.selectionBankChapter.create({
    data: {
      subjectId: input.subjectId,
      title,
      titleHindi: input.titleHindi?.trim() || null,
      chapterNumber: input.chapterNumber ?? (maxOrder._max.chapterNumber ?? 0) + 1,
      order: input.order ?? (maxOrder._max.order ?? 0) + 1,
      ncertReference: input.ncertReference?.trim() || null,
      classLevel: input.classLevel?.trim() || null,
      academicChapterId: input.academicChapterId || null,
      isCustom: input.isCustom ?? !input.academicChapterId,
      createdById: input.createdById || null,
    },
  });

  if (input.academicChapterId && input.importAcademicTopics !== false) {
    const academicTopics = await prisma.academicTopic.findMany({
      where: { chapterId: input.academicChapterId, isActive: true },
      orderBy: [{ displayOrder: "asc" }, { topicNumber: "asc" }],
    });
    if (academicTopics.length > 0) {
      await prisma.selectionBankTopic.createMany({
        data: academicTopics.map((t, idx) => ({
          chapterId: chapter.id,
          title: t.title,
          titleHindi: t.titleHindi,
          topicNumber: t.topicNumber,
          order: idx + 1,
          academicTopicId: t.id,
          createdById: input.createdById || null,
        })),
        skipDuplicates: true,
      });
    }
  }

  return chapter;
}

export async function getChapterDetail(chapterId: string) {
  const chapter = await prisma.selectionBankChapter.findUnique({
    where: { id: chapterId },
    include: {
      subject: true,
      topics: {
        where: { isActive: true },
        orderBy: [{ order: "asc" }, { title: "asc" }],
        include: {
          subtopics: {
            where: { isActive: true },
            orderBy: [{ order: "asc" }, { title: "asc" }],
          },
          _count: { select: { questions: true } },
        },
      },
      questions: {
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        include: {
          topic: { select: { id: true, title: true, titleHindi: true, topicNumber: true, order: true } },
          subtopic: { select: { id: true, title: true, titleHindi: true, subtopicNumber: true } },
          question: {
            include: {
              translations: true,
              assets: { orderBy: { order: "asc" } },
            },
          },
        },
      },
    },
  });

  return chapter;
}

export async function importTopicsToChapter(
  chapterId: string,
  topics: Array<{ title: string; titleHindi?: string; topicNumber?: string }>,
  createdById?: string
) {
  const maxOrder = await prisma.selectionBankTopic.aggregate({
    where: { chapterId },
    _max: { order: true },
  });
  let nextOrder = (maxOrder._max.order ?? 0) + 1;

  const cleaned = topics
    .map((t) => ({
      title: t.title.trim(),
      titleHindi: t.titleHindi?.trim() || null,
      topicNumber: t.topicNumber?.trim() || null,
    }))
    .filter((t) => t.title.length > 0);

  if (cleaned.length === 0) return [];

  const created = [];
  for (const t of cleaned) {
    const existing = await prisma.selectionBankTopic.findUnique({
      where: { chapterId_title: { chapterId, title: t.title } },
    });
    if (!existing) {
      const row = await prisma.selectionBankTopic.create({
        data: {
          chapterId,
          title: t.title,
          titleHindi: t.titleHindi,
          topicNumber: t.topicNumber,
          order: nextOrder++,
          createdById: createdById || null,
        },
      });
      created.push(row);
    }
  }
  return created;
}

export async function parseAndCleanQuestionIds(rawInput: string): Promise<string[]> {
  if (!rawInput || typeof rawInput !== "string") return [];
  const tokens = rawInput
    .split(/[\s,;\n\r\t]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return Array.from(new Set(tokens));
}
