import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { clampOffsetMs, isAcceptedAudio } from "@/lib/solutions/solution-audio";
import { z } from "zod";

export const dynamic = "force-dynamic";

/**
 * §6 — set / replace / clear a question's solution voice-over.
 *
 * The file itself is uploaded via the existing presigned-upload flow
 * (POST /api/files/upload-url with prefix "solutions"); this endpoint records
 * the resulting URL as the question's active voice-over, keeps an AudioUpload
 * history row, and stores the sync offset.
 */
const putSchema = z.object({
  fileUrl: z.string().min(1).max(2000),
  mimeType: z.string().max(100).optional(),
  filename: z.string().max(300).optional(),
  durationSec: z.number().int().min(0).max(24 * 60 * 60).optional(),
  offsetMs: z.number().optional(),
});

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);

    const input = putSchema.parse(await request.json());

    // Reject anything that isn't an accepted audio format when we can tell.
    if ((input.filename || input.mimeType) && !isAcceptedAudio(input.filename, input.mimeType)) {
      return apiError("Voice-over must be an .mp3, .wav or .flac file.", 400);
    }

    const question = await prisma.question.findUnique({ where: { id: params.id }, select: { id: true } });
    if (!question) return apiError("Question not found", 404);

    const offsetMs = clampOffsetMs(input.offsetMs ?? 0);

    const [, updated] = await prisma.$transaction([
      prisma.audioUpload.create({
        data: {
          questionId: params.id,
          fileUrl: input.fileUrl,
          durationSec: input.durationSec ?? null,
          offsetMs,
          uploadedById: session.user.id,
        },
      }),
      prisma.question.update({
        where: { id: params.id },
        data: {
          solutionAudioUrl: input.fileUrl,
          solutionAudioOffsetMs: offsetMs,
          solutionAudioDurationSec: input.durationSec ?? null,
        },
        select: { id: true, solutionAudioUrl: true, solutionAudioOffsetMs: true, solutionAudioDurationSec: true },
      }),
    ]);

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_SOLUTION_AUDIO_SET",
        entityType: "Question",
        entityId: params.id,
        metadata: { fileUrl: input.fileUrl, offsetMs, durationSec: input.durationSec ?? null },
      },
    });

    return apiSuccess({ question: updated });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Only the offset can be nudged without re-uploading (§6.4). */
const patchSchema = z.object({ offsetMs: z.number() });

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);

    const input = patchSchema.parse(await request.json());
    const offsetMs = clampOffsetMs(input.offsetMs);

    const existing = await prisma.question.findUnique({
      where: { id: params.id },
      select: { solutionAudioUrl: true },
    });
    if (!existing) return apiError("Question not found", 404);
    if (!existing.solutionAudioUrl) return apiError("This question has no voice-over to adjust.", 409);

    const updated = await prisma.question.update({
      where: { id: params.id },
      data: { solutionAudioOffsetMs: offsetMs },
      select: { id: true, solutionAudioUrl: true, solutionAudioOffsetMs: true },
    });
    return apiSuccess({ question: updated });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Remove the active voice-over (students fall back to the narrator). History
 * is kept. */
export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_UPDATE);

    const question = await prisma.question.findUnique({ where: { id: params.id }, select: { id: true } });
    if (!question) return apiError("Question not found", 404);

    await prisma.question.update({
      where: { id: params.id },
      data: { solutionAudioUrl: null, solutionAudioOffsetMs: 0, solutionAudioDurationSec: null },
    });

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "QUESTION_SOLUTION_AUDIO_CLEARED",
        entityType: "Question",
        entityId: params.id,
      },
    });

    return apiSuccess({ cleared: true });
  } catch (error) {
    return handleApiError(error);
  }
}
