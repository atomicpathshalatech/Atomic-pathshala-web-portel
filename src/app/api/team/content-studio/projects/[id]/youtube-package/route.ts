import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { runTextRefinementPipeline } from "@/lib/ai-studio/authenticity/text-engine";
import { generateCompleteSeoPackage } from "@/lib/ai-studio/seo/engine";
import { StudioProviderError } from "@/lib/ai-studio/types";

// Two sequential AI calls (refine + SEO); give it more headroom than a single step.
export const maxDuration = 120;

const bodySchema = z.object({
  // SEO inputs
  topic: z.string().trim().min(2, "Topic is required.").max(240),
  subject: z.string().optional(),
  chapter: z.string().optional(),
  seoLanguage: z.string().default("hinglish"),
  videoType: z.string().default("YOUTUBE_VIDEO"),
  channel: z.string().default("MAIN"),

  // Script to humanize
  scriptText: z.string().min(5, "Please provide at least 5 characters of script.").max(40000),
  action: z
    .enum([
      "HUMANIZE",
      "REFINE",
      "IMPROVE",
      "MAKE_CONVERSATIONAL",
      "CONVERT_HINGLISH",
      "CONVERT_ENGLISH",
      "CONVERT_ROMAN_HINDI",
      "FIX_GRAMMAR",
      "PRESERVE_MEANING",
    ])
    .default("HUMANIZE"),
  title: z.string().max(180).optional(),
  contentType: z.string().default("YouTube Script"),
  language: z.string().default("Hinglish – English Script Only"),
  mode: z.string().default("Natural Creator Voice"),
  targetAudience: z.string().default("NEET UG Students"),
  platform: z.string().default("YouTube"),
  targetLength: z.string().default("Medium"),
  customInstructions: z.string().max(2000).optional(),
  creatorVoiceProfileId: z.string().optional().nullable(),
  brandStyleProfileId: z.string().optional().nullable(),
  preferredProvider: z.string().optional(),
  preferredModel: z.string().optional(),

  // Orchestration options
  persistRefinement: z.boolean().default(true),
});

/**
 * One-click "Generate Complete YouTube Package".
 *
 * Composes the two existing, budget-gated engines for a single ContentProject:
 *   1. runTextRefinementPipeline  — humanise/refine the draft script
 *   2. generateCompleteSeoPackage — titles, description, tags, hashtags, chapters,
 *                                   shorts, captions — built from the REFINED script
 *
 * If the SEO step fails on a provider/budget error, the (already-produced) refined
 * script is still returned with `partial: true` so the creator never loses that work.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_SEO);

    const body = bodySchema.parse(await req.json());

    // SeoPackage.projectId is an FK to ContentProject — fail cleanly if it's missing.
    const project = await prisma.contentProject.findUnique({
      where: { id: params.id },
      select: { id: true },
    });
    if (!project) return apiError("Content project not found", 404);

    // ---- Step 1: humanise / refine the script -----------------------------
    const refine = await runTextRefinementPipeline({
      request: {
        inputText: body.scriptText,
        action: body.action,
        contentType: body.contentType,
        language: body.language,
        mode: body.mode,
        targetAudience: body.targetAudience,
        platform: body.platform,
        seoMode: true,
        targetLength: body.targetLength,
        customInstructions: body.customInstructions,
        creatorVoiceProfileId: body.creatorVoiceProfileId ?? undefined,
        brandStyleProfileId: body.brandStyleProfileId ?? undefined,
        preferredProvider: body.preferredProvider,
        preferredModel: body.preferredModel,
      },
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });

    const refinedScript = refine.refinedText;

    // ---- Step 1b: optionally persist refinement history -------------------
    let refinementProjectId: string | null = null;
    if (body.persistRefinement) {
      const created = await prisma.$transaction(async (tx) => {
        const proj = await tx.contentRefinementProject.create({
          data: {
            title:
              body.title?.trim() ||
              `${body.topic} — YouTube Package (${new Date().toLocaleDateString()})`,
            projectKind: "TEXT",
            contentType: body.contentType,
            platform: body.platform,
            language: body.language,
            tone: body.mode,
            targetAudience: body.targetAudience,
            seoMode: true,
            targetLength: body.targetLength,
            customInstructions: body.customInstructions || null,
            creatorVoiceProfileId: body.creatorVoiceProfileId || null,
            brandStyleProfileId: body.brandStyleProfileId || null,
            linkedContentProjectId: params.id,
            currentVersionNumber: 2,
            createdById: session.user.id,
          },
        });

        await tx.contentRefinementVersion.create({
          data: {
            projectId: proj.id,
            versionNumber: 1,
            label: "Original",
            stage: "ORIGINAL",
            originalInput: body.scriptText,
            refinedOutput: body.scriptText,
            createdById: session.user.id,
          },
        });

        await tx.contentRefinementVersion.create({
          data: {
            projectId: proj.id,
            versionNumber: 2,
            label: "Initial refinement",
            stage: "INITIAL_REFINEMENT",
            originalInput: body.scriptText,
            refinedOutput: refinedScript,
            provider: refine.provider,
            model: refine.model,
            creatorVoiceId: body.creatorVoiceProfileId || null,
            brandProfileId: body.brandStyleProfileId || null,
            settingsJson: {
              action: body.action,
              contentType: body.contentType,
              language: body.language,
              mode: body.mode,
              targetAudience: body.targetAudience,
              platform: body.platform,
              seoMode: true,
              targetLength: body.targetLength,
            } as Prisma.InputJsonValue,
            analysisResultJson: {
              stageAnalysis: refine.stageAnalysis,
              qualityAssessment: refine.qualityAssessment,
            } as unknown as Prisma.InputJsonValue,
            createdById: session.user.id,
          },
        });

        return proj;
      });
      refinementProjectId = created.id;
    }

    const refinedPayload = {
      refinedText: refinedScript,
      stageAnalysis: refine.stageAnalysis,
      qualityAssessment: refine.qualityAssessment,
      provider: refine.provider,
      model: refine.model,
      refinementProjectId,
    };

    // ---- Step 2: SEO package from the refined script ----------------------
    try {
      const seoPackage = await generateCompleteSeoPackage({
        projectId: params.id,
        topic: body.topic,
        subject: body.subject,
        chapter: body.chapter,
        language: body.seoLanguage,
        videoType: body.videoType,
        channel: body.channel,
        targetAudience: body.targetAudience,
        scriptText: refinedScript,
        userId: session.user.id,
        roleName: session.user.role ?? undefined,
      });

      return apiSuccess({ partial: false, refined: refinedPayload, seoPackage }, 201);
    } catch (seoErr) {
      // Script already produced (and billed) — don't lose it if SEO is what failed.
      if (seoErr instanceof StudioProviderError) {
        return apiSuccess({
          partial: true,
          refined: refinedPayload,
          seoPackage: null,
          seoError: { message: seoErr.message, code: seoErr.code },
        });
      }
      throw seoErr;
    }
  } catch (err) {
    if (err instanceof StudioProviderError) {
      return apiError(
        err.message,
        err.code === "NOT_CONFIGURED" || err.code === "BUDGET_EXCEEDED" ? 400 : 502,
        { code: err.code }
      );
    }
    return handleApiError(err);
  }
}
