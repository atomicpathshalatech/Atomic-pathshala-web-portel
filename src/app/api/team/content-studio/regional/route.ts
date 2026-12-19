import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeRegionalIntelligence } from "@/lib/ai-studio/youtube/regional-engine";

const RESEARCH_CATEGORY = z.enum(["NEET", "JEE", "BOARDS", "MOTIVATIONAL", "EDUCATIONAL_NEWS"]);

const bodySchema = z.object({
  region: z.string().trim().min(2).max(40),
  category: RESEARCH_CATEGORY.optional(),
  language: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_RESEARCH);

    const region = req.nextUrl.searchParams.get("region") || undefined;
    const reports = await prisma.regionalInsightReport.findMany({
      where: region ? { region } : {},
      orderBy: { createdAt: "desc" },
      take: 12,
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
    const { report, result } = await analyzeRegionalIntelligence({
      region: body.region,
      category: body.category,
      language: body.language,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    return apiSuccess({ report, result }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
