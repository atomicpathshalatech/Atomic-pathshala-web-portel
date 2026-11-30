import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";

const createProjectSchema = z.object({
  title: z.string().min(2).max(180),
  projectKind: z.enum(["TEXT", "THUMBNAIL", "IMAGE"]).default("TEXT"),
  contentType: z.string().default("YouTube Description"),
  platform: z.string().default("YouTube"),
  language: z.string().default("Hinglish – English Script Only"),
  tone: z.string().default("Natural Creator Voice"),
  targetAudience: z.string().default("NEET UG Students"),
  originalInput: z.string().optional(),
  refinedOutput: z.string().optional(),
});

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const projects = await prisma.contentRefinementProject.findMany({
      where: { createdById: session.user.id },
      include: {
        versions: { orderBy: { versionNumber: "desc" }, take: 20 },
        creatorVoiceProfile: { select: { id: true, name: true } },
        brandStyleProfile: { select: { id: true, brandName: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 40,
    });
    return apiSuccess(projects);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const body = createProjectSchema.parse(await req.json());
    const project = await prisma.contentRefinementProject.create({
      data: {
        title: body.title,
        projectKind: body.projectKind,
        contentType: body.contentType,
        platform: body.platform,
        language: body.language,
        tone: body.tone,
        targetAudience: body.targetAudience,
        currentVersionNumber: 1,
        createdById: session.user.id,
        versions: body.originalInput
          ? {
              create: {
                versionNumber: 1,
                label: "Original",
                stage: "ORIGINAL",
                originalInput: body.originalInput,
                refinedOutput: body.refinedOutput || body.originalInput,
                createdById: session.user.id,
              },
            }
          : undefined,
      },
      include: { versions: { orderBy: { versionNumber: "desc" } } },
    });

    return apiSuccess(project, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
