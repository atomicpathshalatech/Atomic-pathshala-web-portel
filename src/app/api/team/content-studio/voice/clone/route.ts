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

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20MB per sample

// Multi-sample Instant Voice Cloning. The ORIGINAL recordings are persisted as
// VoiceProfileSample rows (never overwritten); all of them train one clone, so
// more clean reference audio => a voice that sounds more like the creator.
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
    const description =
      formData.get("description")?.toString().trim() || "Personal educator voice for Atomic Pathshala";
    const setDefault = formData.get("setDefault")?.toString() === "true";

    // Client may send per-sample durations (seconds) as a JSON array aligned to files.
    let durations: number[] = [];
    try {
      const raw = formData.get("durations")?.toString();
      if (raw) durations = JSON.parse(raw) as number[];
    } catch {
      durations = [];
    }

    // Accept multiple `files` (new) and a single `file` (back-compat).
    const multi = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    const single = formData.get("file");
    const files: File[] = multi.length > 0 ? multi : single instanceof File && single.size > 0 ? [single] : [];

    if (name.length < 2) {
      return apiError("Voice profile name must be at least 2 characters.", 400);
    }
    if (consentStatus !== "SELF_CONSENT" && consentStatus !== "AUTHORIZED_CONSENT") {
      return apiError(
        "Please confirm voice ownership or explicit authorization before creating a personal voice.",
        403
      );
    }
    if (files.length === 0 && !existingVoiceId) {
      return apiError("Please record/upload at least one voice sample or enter an existing ElevenLabs Voice ID.", 400, {
        code: "ELEVENLABS_INVALID_AUDIO_SAMPLE",
      });
    }

    const elevenLabsKey = cleanEnvKey("ELEVENLABS_API_KEY");
    let externalVoiceId = existingVoiceId;

    // Persist every sample to R2 first (source preservation), collect buffers.
    const persistedSamples: Array<{
      buffer: Buffer;
      filename: string;
      mimeType: string;
      url: string | null;
      storageKey: string | null;
      assetId: string;
      sizeBytes: number;
      durationSec: number | null;
    }> = [];

    for (const [i, audioFile] of files.entries()) {
      const providedDuration = durations[i];
      if (audioFile.size > MAX_AUDIO_BYTES) {
        return apiError(`Audio sample "${audioFile.name}" exceeds the 20MB limit.`, 400, {
          code: "ELEVENLABS_INVALID_AUDIO_SAMPLE",
        });
      }
      const buf = Buffer.from(await audioFile.arrayBuffer());
      if (buf.length === 0) {
        return apiError("One of the audio samples is empty. Please re-record or re-upload.", 400, {
          code: "ELEVENLABS_INVALID_AUDIO_SAMPLE",
        });
      }
      const mimeType = audioFile.type || "audio/webm";
      const filename = audioFile.name || `voice-sample-${Date.now()}-${i + 1}.webm`;
      const persisted = await persistGeneratedStudioAsset({
        userId: session.user.id,
        assetType: "VOICEOVER",
        buffer: buf,
        filename,
        mimeType,
        title: `Voice Sample: ${name} (${i + 1})`,
        tags: ["voice-sample", "personal-voice", "reference-audio"],
      });
      persistedSamples.push({
        buffer: buf,
        filename,
        mimeType,
        url: persisted.generatedAsset.publicUrl || `/api/files/${persisted.fileAsset.id}/open`,
        storageKey: persisted.generatedAsset.storageKey ?? null,
        assetId: persisted.generatedAsset.id,
        sizeBytes: buf.length,
        durationSec: typeof providedDuration === "number" ? providedDuration : null,
      });
    }

    // Create the clone from ALL samples when we don't already have a voice id.
    if (!externalVoiceId && persistedSamples.length > 0) {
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
      for (const s of persistedSamples) {
        elForm.append("files", new Blob([s.buffer], { type: s.mimeType }), s.filename);
      }

      let elRes: Response;
      try {
        elRes = await fetch("https://api.elevenlabs.io/v1/voices/add", {
          method: "POST",
          headers: { "xi-api-key": elevenLabsKey },
          body: elForm,
          signal: AbortSignal.timeout(60000),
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

    const firstSampleUrl = persistedSamples[0]?.url ?? null;

    const profile = await prisma.voiceProfile.upsert({
      where: { provider_externalVoiceId: { provider: "ELEVENLABS", externalVoiceId } },
      create: {
        name,
        provider: "ELEVENLABS",
        externalVoiceId,
        language,
        tone: "Personal Creator Voice",
        approvedUsage: "EDUCATIONAL_AND_PROMO",
        sampleUrl: firstSampleUrl,
        isCloned: true,
        ownerId: session.user.id,
        consentStatus,
        isActive: true,
        createdById: session.user.id,
      },
      update: {
        name,
        language,
        sampleUrl: firstSampleUrl ?? undefined,
        isCloned: true,
        ownerId: session.user.id,
        consentStatus,
        isActive: true,
      },
    });

    // Store each uploaded sample as reference/training audio.
    if (persistedSamples.length > 0) {
      await prisma.voiceProfileSample.createMany({
        data: persistedSamples.map((s) => ({
          voiceProfileId: profile.id,
          url: s.url,
          storageKey: s.storageKey,
          assetId: s.assetId,
          durationSec: s.durationSec,
          sizeBytes: s.sizeBytes,
          mimeType: s.mimeType,
          included: true,
          createdById: session.user.id,
        })),
      });
    }

    // Optionally make this the default creator voice (only one default at a time).
    if (setDefault) {
      await prisma.$transaction([
        prisma.voiceProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } }),
        prisma.voiceProfile.update({ where: { id: profile.id }, data: { isDefault: true } }),
      ]);
    }

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "CONTENT_STUDIO_PERSONAL_VOICE_CLONE",
        entityType: "VoiceProfile",
        entityId: profile.id,
        metadata: {
          provider: "ELEVENLABS",
          externalVoiceId,
          isCloned: true,
          sampleCount: persistedSamples.length,
          setDefault,
        },
      },
    });

    const fresh = await prisma.voiceProfile.findUnique({
      where: { id: profile.id },
      include: { samples: { orderBy: { createdAt: "asc" } } },
    });

    return apiSuccess({ profile: fresh }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
