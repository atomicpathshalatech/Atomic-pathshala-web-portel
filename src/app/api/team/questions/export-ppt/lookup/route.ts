import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { questionRowToPptItem } from "@/lib/questions/ppt-source";

export interface PptQuestionTranslation {
  statement: string;
  options: Record<string, string>;
  correctOptionIds: string[];
}

export interface PptQuestionItem {
  id: string;
  questionCode: string | null;
  subject: string;
  chapter: string | null;
  topic: string | null;
  type: string;
  difficulty: string;
  sourceLabel: string | null;
  imageUrl: string | null;
  camDrawData: unknown;
  english: PptQuestionTranslation | null;
  hindi: PptQuestionTranslation | null;
  warnings: string[];
}

function parseRawIds(input: string): {
  orderedUnique: string[];
  duplicates: string[];
  invalid: string[];
} {
  const tokens = input
    .split(/[\n,;\t\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const orderedUnique: string[] = [];
  const duplicates: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    // Allow alphanumeric, hyphens, underscores (e.g. QID-1021, AP-CHEM-001, cuid)
    if (token.length < 2 || token.length > 80 || !/^[A-Za-z0-9_-]+$/.test(token)) {
      invalid.push(token);
      continue;
    }
    const key = token.toLowerCase();
    if (seen.has(key)) {
      duplicates.push(token);
      continue;
    }
    seen.add(key);
    orderedUnique.push(token);
  }

  return { orderedUnique, duplicates, invalid };
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("Unauthorized", 401);
    }
    const allowed = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
    if (!allowed) {
      return apiError("Forbidden: Question Bank read permission required.", 403);
    }

    const body = (await req.json().catch(() => ({}))) as { rawInput?: string; ids?: string[] };
    const rawText =
      typeof body.rawInput === "string"
        ? body.rawInput
        : Array.isArray(body.ids)
        ? body.ids.join("\n")
        : "";

    if (!rawText.trim()) {
      return apiError("Please provide at least one Question ID.", 400);
    }

    const { orderedUnique, duplicates, invalid } = parseRawIds(rawText);
    if (orderedUnique.length === 0) {
      return apiSuccess({
        questions: [],
        missing: [],
        duplicates,
        invalid,
      });
    }

    if (orderedUnique.length > 200) {
      return apiError("Maximum 200 Question IDs can be loaded in a single batch.", 400);
    }

    const lowerCodes = orderedUnique.map((id) => id.toLowerCase());

    const rows = await prisma.question.findMany({
      where: {
        OR: [
          { id: { in: orderedUnique } },
          { slug: { in: orderedUnique } },
          { questionCode: { in: orderedUnique, mode: "insensitive" } },
        ],
      },
      include: {
        translations: true,
        assets: {
          orderBy: { order: "asc" },
        },
      },
    });

    // Build lookup map by id, slug, and lowercase questionCode
    const byKey = new Map<string, (typeof rows)[number]>();
    for (const q of rows) {
      byKey.set(q.id.toLowerCase(), q);
      if (q.slug) byKey.set(q.slug.toLowerCase(), q);
      if (q.questionCode) byKey.set(q.questionCode.toLowerCase(), q);
    }

    const questions: PptQuestionItem[] = [];
    const missing: string[] = [];
    const matchedQuestionIds = new Set<string>();

    for (let i = 0; i < orderedUnique.length; i++) {
      const token = orderedUnique[i]!;
      const q = byKey.get(lowerCodes[i]!);
      if (!q) {
        missing.push(token);
        continue;
      }
      if (matchedQuestionIds.has(q.id)) {
        duplicates.push(token);
        continue;
      }
      matchedQuestionIds.add(q.id);

      questions.push(questionRowToPptItem(q));
    }

    return apiSuccess({
      questions,
      missing,
      duplicates,
      invalid,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
