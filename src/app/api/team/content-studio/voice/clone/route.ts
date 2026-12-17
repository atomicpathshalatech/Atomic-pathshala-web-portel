import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { persistGeneratedStudioAsset } from "@/lib/ai-studio/storage";
import {
  classifyElevenLabsHttpError,
  classifyElevenLabsNetworkError,
  cleanEnvKey,
} from "@/lib/ai-studio/voice/elevenlabs-errors";

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20MB

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_VOICE);

    const formData = await req.formData();
    const name = formData.get("name")?.toString().trim() || "";
    const language = formData.get("language")?.toString().trim() || "hi";
    const consentStatus = formData.get("consentStatus")?.toString().trim() || "NONE";
    const existingVoiceId = formData.get("externalVoiceId")?.toString().trim() || "";
    const description = formData.get("description")?.toString().trim() || "Personal educator voice for Atomic Pathshala";
    const audioFile = formData.get("file");

    if (name.length < 2) {
      return apiError("Voice profile name must be at least 2 characters.", 400);
    }
    if (consentStatus !== "SELF_CONSENT" && consentStatus !== "AUTHORIZED_CONSENT") {
      return apiError("Please confirm voice ownership or explicit authorization before creating a personal voice.", 403);
    }

    const elevenLabsKey = cleanEnvKey("ELEVENLABS_API_KEY");
    let externalVoiceId = existingVoiceId;
    let sampleUrl: string | null = null;

    if (audioFile instanceof File) {
      if (audioFile.size === 0) {
        return apiError(
          "Audio sample is empty. Please record or upload a valid audio file.",
          400,
          { code: "ELEVENLABS_INVALID_AUDIO_SAMPLE" }
        );
      }
      if (audioFile.size > MAX_AUDIO_BYTES) {
        return apiError("Audio sample exceeds 20MB limit.", 400, {
          code: "ELEVENLABS_INVALID_AUDIO_SAMPLE",
        });
      }
      const buf = Buffer.from(await audioFile.arrayBuffer());
      if (buf.length === 0) {
        return apiError(
          "Audio sample is empty. Please record or upload a valid audio file.",
          400,
          { code: "ELEVENLABS_INVALID_AUDIO_SAMPLE" }
        );
      }
      const mimeType = audioFile.type || "audio/webm";
      const filename = audioFile.name || `voice-sample-${Date.now()}.webm`;

      // Persist sample in R2 for user reference
      const persisted = await persistGeneratedStudioAsset({
        userId: session.user.id,
        assetType: "VOICEOVER",
        buffer: buf,
        filename,
        mimeType,
        title: `Voice Sample: ${name}`,
        tags: ["voice-sample", "personal-voice"],
      });
      sampleUrl = persisted.generatedAsset.publicUrl || `/api/files/${persisted.fileAsset.id}/open`;

      if (!externalVoiceId) {
        if (!elevenLabsKey) {
          return apiError(
            "ElevenLabs API key (ELEVENLABS_API_KEY) is not configured on the server. Configure ELEVENLABS_API_KEY or provide an existing ElevenLabs Voice ID.",
            400,
            { code: "ELEVENLABS_KEY_MISSING" }
          );
        }

        const elForm = new FormData();
        elForm.append("name", `${name} (${session.user.id.slice(0, 6)})`);
        elForm.append("description", description);
        elForm.append("files", new Blob([buf], { type: mimeType }), filename);

        let elRes: Response;
        try {
          elRes = await fetch("https://api.elevenlabs.io/v1/voices/add", {
            method: "POST",
            headers: {
              "xi-api-key": elevenLabsKey,
            },
            body: elForm,
            signal: AbortSignal.timeout(45000),
          });
        } catch (fetchErr) {
          const failure = classifyElevenLabsNetworkError(fetchErr);
          return apiError(failure.message, failure.httpStatus, { code: failure.code });
        }

        if (!elRes.ok) {
          const errText = await elRes.text().catch(() => "");
          const failure = classifyElevenLabsHttpError(elRes.status, errText, "clone");
          return apiError(failure.message, failure.httpStatus, { code: failure.code });
        }

        const elJson = (await elRes.json()) as { voice_id?: string };
        if (!elJson.voice_id) {
          return apiError("ElevenLabs did not return a voice_id.", 502, {
            code: "ELEVENLABS_NETWORK_ERROR",
          });
        }
        externalVoiceId = elJson.voice_id;
      }
    } else if (!externalVoiceId) {
      return apiError("Please record/upload a voice sample or enter an existing ElevenLabs Voice ID.", 400, {
        code: "ELEVENLABS_INVALID_AUDIO_SAMPLE",
      });
    }

    const profile = await prisma.voiceProfile.upsert({
      where: {
        provider_externalVoiceId: {
          provider: "ELEVENLABS",
          externalVoiceId,
        },
      },
      create: {
        name,
        provider: "ELEVENLABS",
        externalVoiceId,
        language,
        tone: "Personal Creator Voice",
        approvedUsage: "EDUCATIONAL_AND_PROMO",
        sampleUrl,
        isCloned: true,
        ownerId: session.user.id,
        consentStatus,
        isActive: true,
        createdById: session.user.id,
      },
      update: {
        name,
        language,
        sampleUrl: sampleUrl ?? undefined,
        isCloned: true,
        ownerId: session.user.id,
        consentStatus,
        isActive: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "CONTENT_STUDIO_PERSONAL_VOICE_CLONE",
        entityType: "VoiceProfile",
        entityId: profile.id,
        metadata: { provider: "ELEVENLABS", externalVoiceId, isCloned: true },
      },
    });

    return apiSuccess({ profile }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
