import { getServerSession } from "next-auth";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { ensureDefaultCreatorVoiceProfiles } from "@/lib/ai-studio/authenticity/brand-defaults";
import { analyzeCreatorVoiceSamples } from "@/lib/ai-studio/authenticity/voice-engine";

const createVoiceSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(1000).optional(),
  preferredLanguage: z.string().default("Hinglish – English Script Only"),
  hindiEnglishRatio: z.string().default("40% Hindi / 60% English"),
  romanHindiPreference: z.boolean().default(true),
  sentenceLength: z.string().default("Varied"),
  formality: z.string().default("Semi-Formal & Approachable"),
  conversationalLevel: z.string().default("High"),
  humor: z.string().default("Subtle & Relatable"),
  teachingTone: z.string().default("Concept-First & Direct"),
  marketingTone: z.string().default("Authentic & Value-Led"),
  preferredVocabulary: z.array(z.string()).default([]),
  avoidedVocabulary: z.array(z.string()).default([]),
  ctaStyle: z.string().optional(),
  emojiUsage: z.string().default("Minimal & Purposeful"),
  formattingPreference: z.string().default("Clean short paragraphs"),
  commonExpressions: z.array(z.string()).default([]),
  writingRhythm: z.string().optional(),
  samples: z
    .array(
      z.object({
        title: z.string(),
        category: z.string(),
        content: z.string().min(10),
        addedAt: z.string().optional(),
      })
    )
    .optional(),
  autoAnalyzeSamples: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const profiles = await ensureDefaultCreatorVoiceProfiles(session.user.id);
    return apiSuccess(profiles);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const body = createVoiceSchema.parse(await req.json());
    const samples = (body.samples || []).map((s) => ({
      ...s,
      addedAt: s.addedAt || new Date().toISOString(),
    }));

    let analyzed: Awaited<ReturnType<typeof analyzeCreatorVoiceSamples>> | null = null;
    if (body.autoAnalyzeSamples && samples.length > 0) {
      analyzed = await analyzeCreatorVoiceSamples({
        profileName: body.name,
        samples,
        userId: session.user.id,
        roleName: session.user.role ?? undefined,
      });
    }

    if (body.isDefault) {
      await prisma.creatorVoiceProfile.updateMany({
        where: { createdById: session.user.id, isDefault: true },
        data: { isDefault: false },
      });
    }

    const created = await prisma.creatorVoiceProfile.create({
      data: {
        name: body.name,
        description: body.description || analyzed?.summary || null,
        preferredLanguage: analyzed?.preferredLanguage || body.preferredLanguage,
        hindiEnglishRatio: analyzed?.hindiEnglishRatio || body.hindiEnglishRatio,
        romanHindiPreference: analyzed?.romanHindiPreference ?? body.romanHindiPreference,
        sentenceLength: analyzed?.sentenceLength || body.sentenceLength,
        formality: analyzed?.formality || body.formality,
        conversationalLevel: analyzed?.conversationalLevel || body.conversationalLevel,
        humor: analyzed?.humor || body.humor,
        teachingTone: analyzed?.teachingTone || body.teachingTone,
        marketingTone: analyzed?.marketingTone || body.marketingTone,
        preferredVocabulary: analyzed?.preferredVocabulary.length
          ? analyzed.preferredVocabulary
          : body.preferredVocabulary,
        avoidedVocabulary: analyzed?.avoidedVocabulary.length
          ? analyzed.avoidedVocabulary
          : body.avoidedVocabulary,
        ctaStyle: analyzed?.ctaStyle || body.ctaStyle || null,
        emojiUsage: analyzed?.emojiUsage || body.emojiUsage,
        formattingPreference: analyzed?.formattingPreference || body.formattingPreference,
        commonExpressions: analyzed?.commonExpressions.length
          ? analyzed.commonExpressions
          : body.commonExpressions,
        writingRhythm: analyzed?.writingRhythm || body.writingRhythm || null,
        sampleTexts: samples as unknown as Prisma.InputJsonValue,
        analyzedSummary: analyzed ? (analyzed as unknown as Prisma.InputJsonValue) : undefined,
        isDefault: body.isDefault,
        createdById: session.user.id,
      },
    });

    return apiSuccess(created, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
