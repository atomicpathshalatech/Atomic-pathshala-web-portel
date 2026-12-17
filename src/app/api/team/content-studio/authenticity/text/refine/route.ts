import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { runTextRefinementPipeline } from "@/lib/ai-studio/authenticity/text-engine";
import { StudioProviderError } from "@/lib/ai-studio/types";

export const maxDuration = 60;

const refineSchema = z.object({
  projectId: z.string().optional().nullable(),
  title: z.string().max(180).optional(),
  inputText: z.string().min(5, "Please enter at least 5 characters to refine.").max(40000),
  previousRefinedText: z.string().max(40000).optional(),
  action: z
    .enum([
      "REFINE",
      "HUMANIZE",
      "IMPROVE",
      "REFINE_AGAIN",
      "SHORTEN",
      "EXPAND",
      "MAKE_CONVERSATIONAL",
      "MAKE_PROFESSIONAL",
      "IMPROVE_HOOK",
      "IMPROVE_CTA",
      "SIMPLIFY",
      "CHANGE_TONE",
      "CONVERT_HINGLISH",
      "CONVERT_ENGLISH",
      "CONVERT_ROMAN_HINDI",
      "REMOVE_UNNECESSARY_WORDS",
      "FIX_GRAMMAR",
      "PRESERVE_MEANING",
    ])
    .default("REFINE"),
  contentType: z.string().default("YouTube Description"),
  language: z.string().default("Hinglish – English Script Only"),
  mode: z.string().default("Natural Creator Voice"),
  targetAudience: z.string().default("NEET UG Students"),
  platform: z.string().default("YouTube"),
  seoMode: z.boolean().default(false),
  targetLength: z.string().default("Medium"),
  customInstructions: z.string().max(2000).optional(),
  creatorVoiceProfileId: z.string().optional().nullable(),
  brandStyleProfileId: z.string().optional().nullable(),
  preferredProvider: z.string().optional(),
  preferredModel: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = refineSchema.parse(await req.json());

    const result = await runTextRefinementPipeline({
      request: {
        ...body,
        projectId: body.projectId ?? undefined,
      },
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });

    // Persist project & version history
    let projectId = body.projectId || null;
    if (projectId) {
      const existing = await prisma.contentRefinementProject.findUnique({
        where: { id: projectId },
        select: { id: true, createdById: true, currentVersionNumber: true },
      });
      if (!existing || existing.createdById !== session.user.id) {
        projectId = null;
      }
    }

    const project = await prisma.$transaction(async (tx) => {
      let projId = projectId;
      let nextVersion = 1;

      if (!projId) {
        const created = await tx.contentRefinementProject.create({
          data: {
            title: body.title?.trim() || `${body.contentType} — ${new Date().toLocaleDateString()}`,
            projectKind: "TEXT",
            contentType: body.contentType,
            platform: body.platform,
            language: body.language,
            tone: body.mode,
            targetAudience: body.targetAudience,
            seoMode: body.seoMode,
            targetLength: body.targetLength,
            customInstructions: body.customInstructions || null,
            creatorVoiceProfileId: body.creatorVoiceProfileId || null,
            brandStyleProfileId: body.brandStyleProfileId || null,
            currentVersionNumber: 2,
            createdById: session.user.id,
          },
        });
        projId = created.id;

        // Version 1: Original
        await tx.contentRefinementVersion.create({
          data: {
            projectId: projId,
            versionNumber: 1,
            label: "Original",
            stage: "ORIGINAL",
            originalInput: body.inputText,
            refinedOutput: body.inputText,
            createdById: session.user.id,
          },
        });
        nextVersion = 2;
      } else {
        const latest = await tx.contentRefinementVersion.findFirst({
          where: { projectId: projId },
          orderBy: { versionNumber: "desc" },
          select: { versionNumber: true },
        });
        nextVersion = (latest?.versionNumber ?? 0) + 1;
        await tx.contentRefinementProject.update({
          where: { id: projId },
          data: {
            contentType: body.contentType,
            platform: body.platform,
            language: body.language,
            tone: body.mode,
            targetAudience: body.targetAudience,
            seoMode: body.seoMode,
            targetLength: body.targetLength,
            customInstructions: body.customInstructions || null,
            creatorVoiceProfileId: body.creatorVoiceProfileId || null,
            brandStyleProfileId: body.brandStyleProfileId || null,
            currentVersionNumber: nextVersion,
          },
        });
      }

      const stage = body.action === "REFINE" ? "INITIAL_REFINEMENT" : "TONE_REFINEMENT";
      const label =
        nextVersion === 2
          ? "Initial refinement"
          : `${body.action.replace(/_/g, " ").toLowerCase()} (v${nextVersion})`;

      const version = await tx.contentRefinementVersion.create({
        data: {
          projectId: projId,
          versionNumber: nextVersion,
          label,
          stage,
          originalInput: body.inputText,
          refinedOutput: result.refinedText,
          provider: result.provider,
          model: result.model,
          creatorVoiceId: body.creatorVoiceProfileId || null,
          brandProfileId: body.brandStyleProfileId || null,
          settingsJson: {
            action: body.action,
            contentType: body.contentType,
            language: body.language,
            mode: body.mode,
            targetAudience: body.targetAudience,
            platform: body.platform,
            seoMode: body.seoMode,
            targetLength: body.targetLength,
          } as Prisma.InputJsonValue,
          analysisResultJson: {
            stageAnalysis: result.stageAnalysis,
            qualityAssessment: result.qualityAssessment,
          } as unknown as Prisma.InputJsonValue,
          detectionJson: result.detection as unknown as Prisma.InputJsonValue,
          changeLedgerJson: result.changeLedger as unknown as Prisma.InputJsonValue,
          createdById: session.user.id,
        },
      });

      const fullProject = await tx.contentRefinementProject.findUnique({
        where: { id: projId },
        include: {
          versions: { orderBy: { versionNumber: "desc" }, take: 20 },
        },
      });

      return { fullProject, version };
    });

    return apiSuccess({
      ...result,
      project: project.fullProject,
      version: project.version,
    });
  } catch (err) {
    if (err instanceof StudioProviderError) {
      return apiError(err.message, err.code === "NOT_CONFIGURED" || err.code === "BUDGET_EXCEEDED" ? 400 : 502, {
        code: err.code,
      });
    }
    return handleApiError(err);
  }
}
