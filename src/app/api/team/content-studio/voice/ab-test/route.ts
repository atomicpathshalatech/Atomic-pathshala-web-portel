import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { isVoiceProviderConfigured, synthesizeVoiceSegment } from "@/lib/ai-studio/voice/providers";
import { persistGeneratedStudioAsset } from "@/lib/ai-studio/storage";

export const maxDuration = 120;

const DEFAULT_TEST_SENTENCE =
  "Namaste! Aaj hum NEET ke liye Organic Chemistry mein Hybridisation, Electronegativity aur Resonance samjhenge. Chaliye shuru karte hain!";

// Three variants of the SAME line, same voice id — only the delivery settings
// differ, so the creator can hear which settings best match their real voice.
const VARIANTS: Array<{ label: string; settings: Record<string, number | boolean> }> = [
  { label: "Balanced", settings: { stability: 0.5, similarityBoost: 0.9, style: 0.0, useSpeakerBoost: true } },
  { label: "Expressive", settings: { stability: 0.35, similarityBoost: 0.85, style: 0.3, useSpeakerBoost: true } },
  { label: "Stable & Clear", settings: { stability: 0.65, similarityBoost: 0.95, style: 0.0, useSpeakerBoost: true } },
];

const generateSchema = z.object({
  action: z.literal("generate"),
  voiceProfileId: z.string(),
  text: z.string().trim().min(3).max(600).optional(),
});
const approveSchema = z.object({
  action: z.literal("approve"),
  voiceProfileId: z.string(),
  testSampleId: z.string(),
});
const bodySchema = z.discriminatedUnion("action", [generateSchema, approveSchema]);

function modelForProvider(provider: string): string {
  return provider === "ELEVENLABS"
    ? "eleven_multilingual_v2"
    : provider === "SARVAM"
    ? "bulbul:v2"
    : "tts-1";
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_VOICE);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());

    const profile = await prisma.voiceProfile.findUnique({ where: { id: body.voiceProfileId } });
    if (!profile) return apiError("Voice profile not found", 404);

    if (body.action === "approve") {
      const sample = await prisma.voiceTestSample.findFirst({
        where: { id: body.testSampleId, voiceProfileId: profile.id },
      });
      if (!sample) return apiError("Test sample not found", 404);

      await prisma.$transaction([
        prisma.voiceTestSample.updateMany({
          where: { voiceProfileId: profile.id, approved: true },
          data: { approved: false },
        }),
        prisma.voiceTestSample.update({ where: { id: sample.id }, data: { approved: true } }),
        prisma.voiceProfile.update({
          where: { id: profile.id },
          data: { preferredSettings: (sample.settingsJson ?? {}) as object },
        }),
      ]);

      const updated = await prisma.voiceProfile.findUnique({ where: { id: profile.id } });
      return apiSuccess({ profile: updated });
    }

    // action === "generate"
    if (!isVoiceProviderConfigured(profile.provider)) {
      return apiError(
        `${profile.provider} is not configured on the server, so A/B samples cannot be generated. Configure its API key first.`,
        400
      );
    }

    const text = body.text?.trim() || DEFAULT_TEST_SENTENCE;
    const model = modelForProvider(profile.provider);
    const samples = [];
    const errors: string[] = [];

    for (const variant of VARIANTS) {
      try {
        const res = await synthesizeVoiceSegment({
          provider: profile.provider,
          model,
          voiceId: profile.externalVoiceId,
          text,
          format: "mp3",
          stability: variant.settings.stability as number,
          styleExaggeration: variant.settings.style as number,
          similarityBoost: variant.settings.similarityBoost as number,
          useSpeakerBoost: variant.settings.useSpeakerBoost as boolean,
          userId: session.user.id,
          roleName: session.user.role ?? undefined,
        });
        const { generatedAsset } = await persistGeneratedStudioAsset({
          userId: session.user.id,
          assetType: "VOICEOVER",
          buffer: res.buffer,
          filename: `ab-${profile.id}-${variant.label.replace(/\s+/g, "-").toLowerCase()}.mp3`,
          mimeType: res.mimeType,
          title: `A/B: ${profile.name} — ${variant.label}`,
          provider: profile.provider,
          model,
          tags: ["voice-ab-test"],
        });
        const sample = await prisma.voiceTestSample.create({
          data: {
            voiceProfileId: profile.id,
            label: variant.label,
            text,
            provider: profile.provider,
            model,
            settingsJson: variant.settings,
            assetId: generatedAsset.id,
            audioUrl: generatedAsset.publicUrl,
            createdById: session.user.id,
          },
        });
        samples.push(sample);
      } catch (err) {
        errors.push(`${variant.label}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (samples.length === 0) {
      return apiError(`Could not generate any A/B samples. ${errors.join(" | ")}`, 502);
    }

    return apiSuccess({ samples, errors });
  } catch (err) {
    return handleApiError(err);
  }
}
