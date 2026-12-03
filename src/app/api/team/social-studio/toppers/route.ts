import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { ForbiddenError } from "@/lib/rbac/guard";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { getTopperCandidates, type TopperTemplateType } from "@/lib/social-studio/topper-service";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const data = await getTopperCandidates(ctx, {
      testId: sp.get("testId") || undefined,
      templateType: (sp.get("templateType") as TopperTemplateType) || undefined,
    });
    return apiSuccess(data);
  } catch (error) {
    return handleApiError(error);
  }
}

const consentSchema = z.object({
  studentId: z.string().min(1),
  consentStatus: z.enum(["PENDING", "APPROVED", "REVOKED"]),
  allowName: z.boolean(),
  allowPhoto: z.boolean(),
  allowScore: z.boolean(),
  notes: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    if (!ctx.canApprove && !ctx.isAdmin) {
      throw new ForbiddenError("Approval permission required to update student consent.");
    }
    const input = consentSchema.parse(await request.json());

    const record = await prisma.studentRecognitionConsent.upsert({
      where: { studentId: input.studentId },
      update: {
        consentStatus: input.consentStatus,
        allowName: input.allowName,
        allowPhoto: input.allowPhoto,
        allowScore: input.allowScore,
        notes: input.notes ?? null,
        consentedBy: ctx.userId,
        consentedAt: input.consentStatus === "APPROVED" ? new Date() : null,
        updatedById: ctx.userId,
      },
      create: {
        studentId: input.studentId,
        consentStatus: input.consentStatus,
        allowName: input.allowName,
        allowPhoto: input.allowPhoto,
        allowScore: input.allowScore,
        notes: input.notes ?? null,
        consentedBy: ctx.userId,
        consentedAt: input.consentStatus === "APPROVED" ? new Date() : null,
        updatedById: ctx.userId,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: ctx.userId,
        action: "SOCIAL_STUDIO_CONSENT_UPDATED",
        entityType: "StudentRecognitionConsent",
        entityId: record.id,
        metadata: { studentId: input.studentId, consentStatus: input.consentStatus },
      },
    });

    return apiSuccess({ consent: record });
  } catch (error) {
    return handleApiError(error);
  }
}
