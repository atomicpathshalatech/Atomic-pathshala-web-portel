import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";

const saveEditSchema = z.object({
  title: z.string().max(180).optional(),
  originalInput: z.string().optional(),
  userEditedOutput: z.string().min(1),
  label: z.string().max(120).optional(),
});

export async function PATCH(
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

    const body = saveEditSchema.parse(await req.json());
    const updated = await prisma.$transaction(async (tx) => {
      const latest = await tx.contentRefinementVersion.findFirst({
        where: { projectId: id },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true, originalInput: true },
      });
      const versionNumber = (latest?.versionNumber ?? 0) + 1;

      await tx.contentRefinementVersion.create({
        data: {
          projectId: id,
          versionNumber,
          label: body.label || `Final manual edits (v${versionNumber})`,
          stage: "MANUAL_EDIT",
          originalInput: body.originalInput ?? latest?.originalInput ?? null,
          refinedOutput: body.userEditedOutput,
          userEditedOutput: body.userEditedOutput,
          createdById: session.user.id,
        },
      });

      return tx.contentRefinementProject.update({
        where: { id },
        data: {
          ...(body.title ? { title: body.title } : {}),
          currentVersionNumber: versionNumber,
        },
        include: { versions: { orderBy: { versionNumber: "desc" }, take: 20 } },
      });
    });

    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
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

    await prisma.contentRefinementProject.delete({ where: { id } });
    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
