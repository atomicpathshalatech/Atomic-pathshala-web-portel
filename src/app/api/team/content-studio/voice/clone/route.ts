import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { persistGeneratedStudioAsset } from "@/lib/ai-studio/storage";

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20MB

function cleanKey(envRef: string): string | null {
  const raw = process.env[envRef];
  if (!raw) return null;
  let k = raw.trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k.length > 0 ? k : null;
}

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

    const elevenLabsKey = cleanKey("ELEVENLABS_API_KEY");
    let externalVoiceId = existingVoiceId;
    let sampleUrl: string | null = null;

    if (audioFile instanceof File) {
      if (audioFile.size > MAX_AUDIO_BYTES) {
        return apiError("Audio sample exceeds 20MB limit.", 400);
      }
      const buf = Buffer.from(await audioFile.arrayBuffer());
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
            "ElevenLabs API key (ELEVENLABS_API_KEY) is required to clone a personal voice from an audio sample. Configure ELEVENLABS_API_KEY or provide an existing ElevenLabs Voice ID.",
            400
          );
        }

        const elForm = new FormData();
        elForm.append("name", `${name} (${session.user.id.slice(0, 6)})`);
        elForm.append("description", description);
        elForm.append("files", new Blob([buf], { type: mimeType }), filename);

        const elRes = await fetch("https://api.elevenlabs.io/v1/voices/add", {
          method: "POST",
          headers: {
            "xi-api-key": elevenLabsKey,
          },
          body: elForm,
          signal: AbortSignal.timeout(45000),
        });

        if (!elRes.ok) {
          const errText = await elRes.text().catch(() => "");
          return apiError(`ElevenLabs voice cloning failed (${elRes.status}): ${errText.slice(0, 240)}`, 502);
        }

        const elJson = (await elRes.json()) as { voice_id?: string };
        if (!elJson.voice_id) {
          return apiError("ElevenLabs did not return a voice_id.", 502);
        }
        externalVoiceId = elJson.voice_id;
      }
    } else if (!externalVoiceId) {
      return apiError("Please record/upload a voice sample or enter an existing ElevenLabs Voice ID.", 400);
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
