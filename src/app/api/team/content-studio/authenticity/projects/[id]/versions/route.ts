import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";

const versionActionSchema = z.object({
  action: z.enum(["RESTORE", "RENAME", "DELETE"]),
  versionId: z.string().min(1),
  label: z.string().max(120).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const { id } = await params;
    const project = await prisma.contentRefinementProject.findUnique({ where: { id } });
    if (!project || project.createdById !== session.user.id) {
      return apiError("Project not found.", 404);
    }

    const body = versionActionSchema.parse(await req.json());
    const target = await prisma.contentRefinementVersion.findUnique({
      where: { id: body.versionId },
    });
    if (!target || target.projectId !== id) {
      return apiError("Version not found.", 404);
    }

    if (body.action === "RENAME") {
      if (!body.label?.trim()) return apiError("Version label is required.", 400);
      await prisma.contentRefinementVersion.update({
        where: { id: target.id },
        data: { label: body.label.trim() },
      });
    } else if (body.action === "DELETE") {
      await prisma.contentRefinementVersion.delete({ where: { id: target.id } });
    } else if (body.action === "RESTORE") {
      await prisma.$transaction(async (tx) => {
        const latest = await tx.contentRefinementVersion.findFirst({
          where: { projectId: id },
          orderBy: { versionNumber: "desc" },
          select: { versionNumber: true },
        });
        const nextVer = (latest?.versionNumber ?? 0) + 1;
        await tx.contentRefinementVersion.create({
          data: {
            projectId: id,
            versionNumber: nextVer,
            label: `Restored from v${target.versionNumber}`,
            stage: target.stage,
            originalInput: target.originalInput,
            refinedOutput: target.userEditedOutput || target.refinedOutput,
            userEditedOutput: target.userEditedOutput,
            originalImageUrl: target.originalImageUrl,
            refinedImageUrl: target.refinedImageUrl,
            variationUrls: (target.variationUrls as Prisma.InputJsonValue) ?? undefined,
            provider: target.provider,
            model: target.model,
            settingsJson: (target.settingsJson as Prisma.InputJsonValue) ?? undefined,
            analysisResultJson: (target.analysisResultJson as Prisma.InputJsonValue) ?? undefined,
            imageAnalysisJson: (target.imageAnalysisJson as Prisma.InputJsonValue) ?? undefined,
            qualityReportJson: (target.qualityReportJson as Prisma.InputJsonValue) ?? undefined,
            createdById: session.user.id,
          },
        });
        await tx.contentRefinementProject.update({
          where: { id },
          data: { currentVersionNumber: nextVer },
        });
      });
    }

    const updatedProject = await prisma.contentRefinementProject.findUnique({
      where: { id },
      include: { versions: { orderBy: { versionNumber: "desc" }, take: 25 } },
    });
    return apiSuccess(updatedProject);
  } catch (err) {
    return handleApiError(err);
  }
}
