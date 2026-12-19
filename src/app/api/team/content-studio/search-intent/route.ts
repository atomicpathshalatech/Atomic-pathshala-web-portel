import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeSearchIntent } from "@/lib/ai-studio/youtube/search-intent-engine";

const RESEARCH_CATEGORY = z.enum(["NEET", "JEE", "BOARDS", "MOTIVATIONAL", "EDUCATIONAL_NEWS"]);

const bodySchema = z.object({
  topic: z.string().trim().min(2).max(240),
  category: RESEARCH_CATEGORY.optional(),
  language: z.string().optional(),
  projectId: z.string().optional(),
  channelKey: z.enum(["MAIN", "APP"]).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_RESEARCH);

    const projectId = req.nextUrl.searchParams.get("projectId") || undefined;
    const reports = await prisma.searchIntentReport.findMany({
      where: projectId ? { projectId } : {},
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    return apiSuccess({ reports });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_RESEARCH);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());
    const { report, result } = await analyzeSearchIntent({
      topic: body.topic,
      category: body.category,
      language: body.language,
      projectId: body.projectId,
      channelKey: body.channelKey,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    return apiSuccess({ report, result }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
