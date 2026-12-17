import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { waitUntil } from "@vercel/functions";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { createStudioJob } from "@/lib/ai-studio/jobs";
import {
  ensurePackageSections,
  runContentPackage,
  PACKAGE_JOB_TASK_TYPE,
} from "@/lib/ai-studio/production/package-orchestrator";
import { PACKAGE_SECTION_KEYS, PackageSectionKey } from "@/lib/ai-studio/production/package-sections";

export const maxDuration = 300;

/** GET: the full package — all 10 sections (ordered) + the latest package job. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const project = await prisma.contentProject.findUnique({
      where: { id: params.id },
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        topic: true,
        subject: true,
        chapter: true,
        targetAudience: true,
        platform: true,
        objective: true,
        language: true,
      },
    });
    if (!project) return apiError("Content project not found", 404);

    await ensurePackageSections(params.id, session.user.id);

    const [sections, job] = await Promise.all([
      prisma.contentPackageSection.findMany({
        where: { projectId: params.id },
        include: { _count: { select: { versions: true } } },
      }),
      prisma.aiGenerationJob.findFirst({
        where: { projectId: params.id, taskType: PACKAGE_JOB_TASK_TYPE },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    // Return sections in canonical order.
    const byKey = new Map(sections.map((s) => [s.sectionKey, s]));
    const ordered = PACKAGE_SECTION_KEYS.map((key) => byKey.get(key)).filter(Boolean);

    return apiSuccess({
      project,
      sections: ordered,
      job: job
        ? { id: job.id, status: job.status, progress: job.progress, errorMessage: job.errorMessage }
        : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST: start (or regenerate) package generation in the background.
 * Body: { only?: PackageSectionKey[] } — omit to generate everything.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const project = await prisma.contentProject.findUnique({
      where: { id: params.id },
      select: { id: true, status: true },
    });
    if (!project) return apiError("Content project not found", 404);

    let only: PackageSectionKey[] | undefined;
    try {
      const body = (await req.json()) as { only?: unknown };
      if (Array.isArray(body?.only)) {
        only = body.only.filter((k): k is PackageSectionKey =>
          (PACKAGE_SECTION_KEYS as readonly string[]).includes(k)
        );
      }
    } catch {
      // no body — generate everything
    }

    await ensurePackageSections(params.id, session.user.id);

    // Reset the sections we're about to (re)generate to PENDING, but never an
    // APPROVED one (those are protected from overwrite).
    await prisma.contentPackageSection.updateMany({
      where: {
        projectId: params.id,
        status: { not: "APPROVED" },
        ...(only && only.length ? { sectionKey: { in: only } } : {}),
      },
      data: { status: "PENDING", errorMessage: null },
    });

    if (project.status === "IDEA") {
      await prisma.contentProject.update({
        where: { id: params.id },
        data: { status: "RESEARCHING" },
      });
    }

    const job = await createStudioJob({
      userId: session.user.id,
      projectId: params.id,
      modality: "TEXT",
      taskType: PACKAGE_JOB_TASK_TYPE,
    });

    const userId = session.user.id;
    const roleName = session.user.role ?? undefined;
    waitUntil(
      runContentPackage({ projectId: params.id, userId, roleName, jobId: job.id, only }).catch(
        () => undefined
      )
    );

    return apiSuccess({ jobId: job.id, started: true }, 202);
  } catch (err) {
    return handleApiError(err);
  }
}
