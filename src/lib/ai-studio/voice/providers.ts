import "server-only";
import OpenAI from "openai";
import { prisma } from "@/lib/prisma";
import { assertStudioBudget, recordStudioUsage } from "../budget";
import { StudioProviderError } from "../types";
import { VOICE_PROVIDER_CAPABILITIES } from "./capabilities";
import {
  classifyElevenLabsHttpError,
  classifyElevenLabsNetworkError,
  cleanEnvKey,
} from "./elevenlabs-errors";

export function isVoiceProviderConfigured(provider: string): boolean {
  const cap = VOICE_PROVIDER_CAPABILITIES[provider];
  if (!cap) return false;
  return Boolean(cleanEnvKey(cap.envKeyRef));
}

/**
 * The creator's default voice: the profile explicitly marked default, else the
 * most recently updated cloned + consented profile. Returns null if none exists
 * (the caller then keeps its own provider — never a silent generic substitution
 * for a profile the user actually picked).
 */
export async function resolveDefaultVoiceProfile() {
  const explicit = await prisma.voiceProfile.findFirst({
    where: { isDefault: true, isActive: true, isCloned: true },
  });
  if (explicit) return explicit;
  return prisma.voiceProfile.findFirst({
    where: { isCloned: true, isActive: true, consentStatus: { not: "NONE" } },
    orderBy: { updatedAt: "desc" },
  });
}

export async function synthesizeVoiceSegment(params: {
  provider: string;
  model: string;
  voiceId: string;
  text: string;
  format: "mp3" | "wav";
  speed?: number;
  stability?: number;
  styleExaggeration?: number;
  similarityBoost?: number;
  useSpeakerBoost?: boolean;
  pitch?: number;
  instructions?: string;
  userId: string;
  roleName?: string;
  projectId?: string;
}): Promise<{ buffer: Buffer; mimeType: string; durationMs: number; costUsd: number }> {
  const cap = VOICE_PROVIDER_CAPABILITIES[params.provider];
  if (!cap) {
    throw new StudioProviderError(`Unknown voice provider: ${params.provider}`, "NOT_CONFIGURED", params.provider, false);
  }

  const modelMeta = cap.models.find((m) => m.id === params.model) || cap.models[0];
  const ratePer1K = modelMeta?.costPer1KCharsUsd ?? 0.015;
  const costUsd = Number(((params.text.length / 1000) * ratePer1K).toFixed(6));

  await assertStudioBudget({
    userId: params.userId,
    roleName: params.roleName,
    projectId: params.projectId,
    estimatedCostUsd: costUsd,
  });

  const apiKey = cleanEnvKey(cap.envKeyRef);
  if (!apiKey) {
    throw new StudioProviderError(
      `${cap.label} API key (${cap.envKeyRef}) is missing in the server environment.`,
      "NOT_CONFIGURED",
      params.provider,
      false
    );
  }

  const start = Date.now();
  try {
    let buffer: Buffer;
    let mimeType = params.format === "wav" ? "audio/wav" : "audio/mpeg";

    if (params.provider === "OPENAI") {
      const client = new OpenAI({ apiKey });
      const speech = await client.audio.speech.create({
        model: params.model || "tts-1",
        voice: (params.voiceId as "alloy" | "echo" | "fable" | "onyx" | "nova" | "shimmer") || "nova",
        input: params.text,
        speed: params.speed ?? 1.0,
        response_format: params.format,
        ...(params.model === "gpt-4o-mini-tts" && params.instructions
          ? { instructions: params.instructions }
          : {}),
      });
      buffer = Buffer.from(await speech.arrayBuffer());
    } else if (params.provider === "ELEVENLABS") {
      let res: Response;
      try {
        res = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(params.voiceId)}`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Content-Type": "application/json",
              Accept: mimeType,
            },
            body: JSON.stringify({
              text: params.text,
              model_id: params.model || "eleven_multilingual_v2",
              // Clone-optimized defaults: high similarity_boost + speaker boost
              // preserve the creator's identity. All overridable per profile.
              voice_settings: {
                stability: params.stability ?? 0.5,
                similarity_boost: params.similarityBoost ?? 0.9,
                style: params.styleExaggeration ?? 0.0,
                use_speaker_boost: params.useSpeakerBoost ?? true,
              },
            }),
            signal: AbortSignal.timeout(45000),
          }
        );
      } catch (fetchErr) {
        const failure = classifyElevenLabsNetworkError(fetchErr);
        throw new StudioProviderError(failure.message, failure.studioCode, params.provider, failure.retryable);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const failure = classifyElevenLabsHttpError(res.status, errText, "tts");
        throw new StudioProviderError(failure.message, failure.studioCode, params.provider, failure.retryable);
      }
      buffer = Buffer.from(await res.arrayBuffer());
    } else if (params.provider === "SARVAM") {
      const res = await fetch("https://api.sarvam.ai/text-to-speech", {
        method: "POST",
        headers: {
          "api-subscription-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          inputs: [params.text],
          target_language_code: "hi-IN",
          speaker: params.voiceId || "anushka",
          pace: params.speed ?? 1.0,
          pitch: params.pitch ?? 0,
          model: params.model || "bulbul:v2",
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        throw new Error(`Sarvam returned ${res.status}: ${await res.text()}`);
      }
      const data = (await res.json()) as { audios?: string[] };
      const b64 = data.audios?.[0];
      if (!b64) throw new Error("Sarvam returned empty audio payload");
      buffer = Buffer.from(b64, "base64");
      mimeType = "audio/wav";
    } else {
      throw new StudioProviderError(`Unsupported voice provider ${params.provider}`, "NOT_CONFIGURED", params.provider, false);
    }

    const durationMs = Date.now() - start;
    await recordStudioUsage({
      feature: "CONTENT_STUDIO_VOICE",
      provider: params.provider,
      model: params.model,
      modality: "VOICE",
      userId: params.userId,
      projectId: params.projectId,
      durationMs,
      costUsd,
      ok: true,
    });

    return { buffer, mimeType, durationMs, costUsd };
  } catch (err) {
    await recordStudioUsage({
      feature: "CONTENT_STUDIO_VOICE",
      provider: params.provider,
      model: params.model,
      modality: "VOICE",
      userId: params.userId,
      projectId: params.projectId,
      durationMs: Date.now() - start,
      costUsd: null,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
