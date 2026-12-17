import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { waitUntil } from "@vercel/functions";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS, PermissionCode } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { createStudioJob } from "@/lib/ai-studio/jobs";
import {
  runContentPackage,
  PACKAGE_JOB_TASK_TYPE,
} from "@/lib/ai-studio/production/package-orchestrator";
import {
  PACKAGE_SECTION_KEYS,
  PackageSectionKey,
  SECTION_LABELS,
  transitiveDependentsOf,
} from "@/lib/ai-studio/production/package-sections";

export const maxDuration = 300;

const SECTION_PERMISSION: Record<PackageSectionKey, PermissionCode> = {
  STRATEGY: PERMISSIONS.CONTENT_STUDIO_RESEARCH,
  RESEARCH: PERMISSIONS.CONTENT_STUDIO_RESEARCH,
  SCRIPT: PERMISSIONS.CONTENT_STUDIO_SCRIPT,
  VOICE: PERMISSIONS.CONTENT_STUDIO_VOICE,
  VISUALS: PERMISSIONS.CONTENT_STUDIO_VIDEO,
  MUSIC: PERMISSIONS.CONTENT_STUDIO_MUSIC,
  THUMBNAIL: PERMISSIONS.CONTENT_STUDIO_THUMBNAIL,
  SEO: PERMISSIONS.CONTENT_STUDIO_SEO,
  SOCIAL: PERMISSIONS.CONTENT_STUDIO_SEO,
  PUBLISHING: PERMISSIONS.CONTENT_STUDIO_SEO,
};

function parseKey(raw: string): PackageSectionKey | null {
  const upper = raw.toUpperCase();
  return (PACKAGE_SECTION_KEYS as readonly string[]).includes(upper)
    ? (upper as PackageSectionKey)
    : null;
}

/** Flag the transitive dependents of `key` as STALE — but never an APPROVED one. */
async function markDependentsStale(projectId: string, key: PackageSectionKey) {
  const deps = transitiveDependentsOf(key);
  if (deps.length === 0) return;
  await prisma.contentPackageSection.updateMany({
    where: { projectId, sectionKey: { in: deps }, status: { in: ["READY", "FAILED"] } },
    data: { status: "STALE" },
  });
}

/** GET: one section + its version history. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; key: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const key = parseKey(params.key);
    if (!key) return apiError("Unknown section", 400);

    const section = await prisma.contentPackageSection.findUnique({
      where: { projectId_sectionKey: { projectId: params.id, sectionKey: key } },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
          select: {
            id: true,
            versionNumber: true,
            label: true,
            provider: true,
            model: true,
            createdAt: true,
          },
        },
      },
    });
    if (!section) return apiError("Section not found", 404);
    return apiSuccess({ section });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH: edit section content (autosave). Bumps version, snapshots, flags dependents STALE. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string; key: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const key = parseKey(params.key);
    if (!key) return apiError("Unknown section", 400);
    await requirePermission(session.user.id, SECTION_PERMISSION[key]);

    const body = (await req.json()) as { payload?: Record<string, unknown> };
    if (!body?.payload || typeof body.payload !== "object") {
      return apiError("payload is required", 400);
    }

    const section = await prisma.contentPackageSection.findUnique({
      where: { projectId_sectionKey: { projectId: params.id, sectionKey: key } },
    });
    if (!section) return apiError("Section not found", 404);

    const nextVersion = section.version + 1;
    const updated = await prisma.contentPackageSection.update({
      where: { id: section.id },
      data: {
        payloadJson: body.payload as Prisma.InputJsonValue,
        version: nextVersion,
        // An edit un-approves nothing, but a manual edit on a non-approved
        // section keeps it READY; an edit on an APPROVED section keeps APPROVED.
        status: section.status === "APPROVED" ? "APPROVED" : "READY",
      },
    });

    await prisma.contentPackageSectionVersion.create({
      data: {
        sectionId: section.id,
        versionNumber: nextVersion,
        label: `${SECTION_LABELS[key]} (manual edit) v${nextVersion}`,
        payloadJson: body.payload as Prisma.InputJsonValue,
        createdById: session.user.id,
      },
    });

    await markDependentsStale(params.id, key);

    return apiSuccess({ section: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST: section actions.
 * Body: { action: "regenerate" | "approve" | "unapprove" | "restore", versionId?: string }
 */
export async function POST(req: NextRequest, { params }: { params: { id: string; key: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const key = parseKey(params.key);
    if (!key) return apiError("Unknown section", 400);

    const body = (await req.json()) as { action?: string; versionId?: string };
    const action = body?.action;

    const section = await prisma.contentPackageSection.findUnique({
      where: { projectId_sectionKey: { projectId: params.id, sectionKey: key } },
    });
    if (!section) return apiError("Section not found", 404);

    if (action === "approve") {
      await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_PROJECT_APPROVE);
      const updated = await prisma.contentPackageSection.update({
        where: { id: section.id },
        data: { status: "APPROVED", approvedAt: new Date(), approvedById: session.user.id },
      });
      return apiSuccess({ section: updated });
    }

    if (action === "unapprove") {
      await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_PROJECT_APPROVE);
      const updated = await prisma.contentPackageSection.update({
        where: { id: section.id },
        data: { status: "READY", approvedAt: null, approvedById: null },
      });
      return apiSuccess({ section: updated });
    }

    if (action === "restore") {
      await requirePermission(session.user.id, SECTION_PERMISSION[key]);
      if (!body.versionId) return apiError("versionId is required to restore", 400);
      const version = await prisma.contentPackageSectionVersion.findFirst({
        where: { id: body.versionId, sectionId: section.id },
      });
      if (!version) return apiError("Version not found", 404);
      if (section.status === "APPROVED") {
        return apiError("Un-approve this section before restoring an older version.", 409);
      }
      const nextVersion = section.version + 1;
      const updated = await prisma.contentPackageSection.update({
        where: { id: section.id },
        data: {
          payloadJson: (version.payloadJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          version: nextVersion,
          status: "READY",
        },
      });
      await prisma.contentPackageSectionVersion.create({
        data: {
          sectionId: section.id,
          versionNumber: nextVersion,
          label: `Restored from v${version.versionNumber}`,
          payloadJson: (version.payloadJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          createdById: session.user.id,
        },
      });
      await markDependentsStale(params.id, key);
      return apiSuccess({ section: updated });
    }

    if (action === "regenerate") {
      await requirePermission(session.user.id, SECTION_PERMISSION[key]);
      await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);
      if (section.status === "APPROVED") {
        return apiError("Un-approve this section before regenerating it.", 409);
      }

      await prisma.contentPackageSection.update({
        where: { id: section.id },
        data: { status: "PENDING", errorMessage: null },
      });

      const job = await createStudioJob({
        userId: session.user.id,
        projectId: params.id,
        modality: "TEXT",
        taskType: PACKAGE_JOB_TASK_TYPE,
      });

      const userId = session.user.id;
      const roleName = session.user.role ?? undefined;
      waitUntil(
        runContentPackage({ projectId: params.id, userId, roleName, jobId: job.id, only: [key] })
          .then(() => markDependentsStale(params.id, key))
          .catch(() => undefined)
      );

      return apiSuccess({ jobId: job.id, started: true }, 202);
    }

    return apiError("Unknown action", 400);
  } catch (err) {
    return handleApiError(err);
  }
}
