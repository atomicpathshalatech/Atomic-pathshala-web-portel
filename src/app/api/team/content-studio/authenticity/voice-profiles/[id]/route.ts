import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeCreatorVoiceSamples } from "@/lib/ai-studio/authenticity/voice-engine";
import { runTextRefinementPipeline } from "@/lib/ai-studio/authenticity/text-engine";
import { CreatorVoiceSample } from "@/lib/ai-studio/authenticity/types";

const patchSchema = z.object({
  action: z
    .enum(["UPDATE", "ANALYZE_SAMPLES", "TEST_PROFILE", "RESET", "ADD_APPROVED_SAMPLE"])
    .default("UPDATE"),
  approvedTitle: z.string().max(180).optional(),
  approvedContent: z.string().max(40000).optional(),
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(1000).optional().nullable(),
  preferredLanguage: z.string().optional(),
  hindiEnglishRatio: z.string().optional(),
  romanHindiPreference: z.boolean().optional(),
  sentenceLength: z.string().optional(),
  formality: z.string().optional(),
  conversationalLevel: z.string().optional(),
  humor: z.string().optional(),
  teachingTone: z.string().optional(),
  marketingTone: z.string().optional(),
  preferredVocabulary: z.array(z.string()).optional(),
  avoidedVocabulary: z.array(z.string()).optional(),
  ctaStyle: z.string().optional().nullable(),
  emojiUsage: z.string().optional(),
  formattingPreference: z.string().optional(),
  commonExpressions: z.array(z.string()).optional(),
  writingRhythm: z.string().optional().nullable(),
  samples: z
    .array(
      z.object({
        title: z.string(),
        category: z.string(),
        content: z.string(),
        addedAt: z.string().optional(),
      })
    )
    .optional(),
  testText: z.string().optional(),
  isDefault: z.boolean().optional(),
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
    const existing = await prisma.creatorVoiceProfile.findUnique({ where: { id } });
    if (!existing || existing.createdById !== session.user.id) {
      return apiError("Creator Voice profile not found.", 404);
    }

    const body = patchSchema.parse(await req.json());

    if (body.action === "TEST_PROFILE") {
      const sampleText =
        body.testText?.trim() ||
        "In this video, we will learn about Chemical Equilibrium for NEET 2027. Watch till the end and subscribe to our channel.";
      const res = await runTextRefinementPipeline({
        request: {
          inputText: sampleText,
          contentType: "YouTube Description",
          language: existing.preferredLanguage,
          mode: "Natural Creator Voice",
          targetAudience: "NEET UG Students",
          platform: "YouTube",
          seoMode: false,
          targetLength: "Medium",
          creatorVoiceProfileId: existing.id,
        },
        userId: session.user.id,
        roleName: session.user.role ?? undefined,
      });
      return apiSuccess({ testOutput: res.refinedText, qualityAssessment: res.qualityAssessment });
    }

    // §2 learning loop: append a USER-APPROVED output as a new style sample,
    // then refresh the learned fingerprint. Learn only from approved content.
    if (body.action === "ADD_APPROVED_SAMPLE") {
      const content = body.approvedContent?.trim();
      if (!content || content.length < 20) {
        return apiError("Approved sample is too short to learn from.", 400);
      }
      const prior = (existing.sampleTexts as unknown as CreatorVoiceSample[]) || [];
      const nextSamples: CreatorVoiceSample[] = [
        ...prior,
        {
          title: body.approvedTitle?.trim() || `Approved output ${new Date().toLocaleDateString()}`,
          category: "approved-output",
          content: content.slice(0, 8000),
          addedAt: new Date().toISOString(),
        },
      ].slice(-24);

      let analyzed: Awaited<ReturnType<typeof analyzeCreatorVoiceSamples>> | null = null;
      try {
        analyzed = await analyzeCreatorVoiceSamples({
          profileName: existing.name,
          samples: nextSamples,
          userId: session.user.id,
          roleName: session.user.role ?? undefined,
        });
      } catch {
        analyzed = null;
      }

      const updated = await prisma.creatorVoiceProfile.update({
        where: { id },
        data: {
          sampleTexts: nextSamples as unknown as Prisma.InputJsonValue,
          ...(analyzed
            ? {
                preferredVocabulary: analyzed.preferredVocabulary,
                avoidedVocabulary: analyzed.avoidedVocabulary,
                commonExpressions: analyzed.commonExpressions,
                writingRhythm: analyzed.writingRhythm,
                analyzedSummary: analyzed as unknown as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
      return apiSuccess({ profile: updated, learned: Boolean(analyzed), sampleCount: nextSamples.length });
    }

    if (body.action === "ANALYZE_SAMPLES") {
      const samples = (body.samples ||
        (existing.sampleTexts as unknown as CreatorVoiceSample[]) ||
        []) as CreatorVoiceSample[];
      if (samples.length === 0) {
        return apiError("Add at least one writing sample before analyzing.", 400);
      }
      const analyzed = await analyzeCreatorVoiceSamples({
        profileName: existing.name,
        samples,
        userId: session.user.id,
        roleName: session.user.role ?? undefined,
      });
      const updated = await prisma.creatorVoiceProfile.update({
        where: { id },
        data: {
          preferredLanguage: analyzed.preferredLanguage,
          hindiEnglishRatio: analyzed.hindiEnglishRatio,
          romanHindiPreference: analyzed.romanHindiPreference,
          sentenceLength: analyzed.sentenceLength,
          formality: analyzed.formality,
          conversationalLevel: analyzed.conversationalLevel,
          humor: analyzed.humor,
          teachingTone: analyzed.teachingTone,
          marketingTone: analyzed.marketingTone,
          preferredVocabulary: analyzed.preferredVocabulary,
          avoidedVocabulary: analyzed.avoidedVocabulary,
          ctaStyle: analyzed.ctaStyle,
          emojiUsage: analyzed.emojiUsage,
          formattingPreference: analyzed.formattingPreference,
          commonExpressions: analyzed.commonExpressions,
          writingRhythm: analyzed.writingRhythm,
          description: analyzed.summary,
          sampleTexts: samples as unknown as Prisma.InputJsonValue,
          analyzedSummary: analyzed as unknown as Prisma.InputJsonValue,
        },
      });
      return apiSuccess(updated);
    }

    if (body.action === "RESET") {
      const updated = await prisma.creatorVoiceProfile.update({
        where: { id },
        data: {
          preferredVocabulary: [],
          avoidedVocabulary: [],
          commonExpressions: [],
          sampleTexts: Prisma.JsonNull,
          analyzedSummary: Prisma.JsonNull,
          sentenceLength: "Varied",
          formality: "Semi-Formal & Approachable",
          conversationalLevel: "High",
          humor: "Subtle & Relatable",
        },
      });
      return apiSuccess(updated);
    }

    if (body.isDefault) {
      await prisma.creatorVoiceProfile.updateMany({
        where: { createdById: session.user.id, isDefault: true },
        data: { isDefault: false },
      });
    }

    const updated = await prisma.creatorVoiceProfile.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.preferredLanguage !== undefined ? { preferredLanguage: body.preferredLanguage } : {}),
        ...(body.hindiEnglishRatio !== undefined ? { hindiEnglishRatio: body.hindiEnglishRatio } : {}),
        ...(body.romanHindiPreference !== undefined ? { romanHindiPreference: body.romanHindiPreference } : {}),
        ...(body.sentenceLength !== undefined ? { sentenceLength: body.sentenceLength } : {}),
        ...(body.formality !== undefined ? { formality: body.formality } : {}),
        ...(body.conversationalLevel !== undefined ? { conversationalLevel: body.conversationalLevel } : {}),
        ...(body.humor !== undefined ? { humor: body.humor } : {}),
        ...(body.teachingTone !== undefined ? { teachingTone: body.teachingTone } : {}),
        ...(body.marketingTone !== undefined ? { marketingTone: body.marketingTone } : {}),
        ...(body.preferredVocabulary !== undefined ? { preferredVocabulary: body.preferredVocabulary } : {}),
        ...(body.avoidedVocabulary !== undefined ? { avoidedVocabulary: body.avoidedVocabulary } : {}),
        ...(body.ctaStyle !== undefined ? { ctaStyle: body.ctaStyle } : {}),
        ...(body.emojiUsage !== undefined ? { emojiUsage: body.emojiUsage } : {}),
        ...(body.formattingPreference !== undefined ? { formattingPreference: body.formattingPreference } : {}),
        ...(body.commonExpressions !== undefined ? { commonExpressions: body.commonExpressions } : {}),
        ...(body.writingRhythm !== undefined ? { writingRhythm: body.writingRhythm } : {}),
        ...(body.samples !== undefined
          ? { sampleTexts: body.samples as unknown as Prisma.InputJsonValue }
          : {}),
        ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
      },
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
    const existing = await prisma.creatorVoiceProfile.findUnique({ where: { id } });
    if (!existing || existing.createdById !== session.user.id) {
      return apiError("Creator Voice profile not found.", 404);
    }

    await prisma.creatorVoiceProfile.delete({ where: { id } });
    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
