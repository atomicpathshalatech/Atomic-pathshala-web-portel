import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { securityConfigUpdateSchema } from "@/lib/validation/security";
import { extractScreenProtectionPolicy } from "@/lib/security/screen-protection-server";
import { apiSuccess, handleApiError } from "@/lib/api/response";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    await requirePermission(session?.user?.id, PERMISSIONS.SECURITY_CONFIG_MANAGE);

    const config = await prisma.securityConfig.upsert({
      where: { id: "singleton" },
      update: {},
      create: { id: "singleton" },
    });

    return apiSuccess({
      config,
      screenProtection: extractScreenProtectionPolicy(config),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.SECURITY_CONFIG_MANAGE);

    const data = securityConfigUpdateSchema.parse(await request.json());

    const updateData: Record<string, unknown> = {};
    if (data.policy !== undefined) {
      updateData.policy = data.policy;
    }
    if (data.screenProtection) {
      const sp = data.screenProtection;
      if (sp.liveClasses !== undefined) updateData.protectLiveClasses = sp.liveClasses;
      if (sp.recordedClasses !== undefined) updateData.protectRecordedClasses = sp.recordedClasses;
      if (sp.videoPlayback !== undefined) updateData.protectVideoPlayback = sp.videoPlayback;
      if (sp.pdfNotesViewer !== undefined) updateData.protectPdfNotesViewer = sp.pdfNotesViewer;
      if (sp.testPortal !== undefined) updateData.protectTestPortal = sp.testPortal;
      if (sp.pyqSection !== undefined) updateData.protectPyqSection = sp.pyqSection;
      if (sp.questionPracticeZone !== undefined) updateData.protectQuestionPracticeZone = sp.questionPracticeZone;
      if (sp.doubtSection !== undefined) updateData.protectDoubtSection = sp.doubtSection;
      if (sp.dppSection !== undefined) updateData.protectDppSection = sp.dppSection;
      if (sp.courseContent !== undefined) updateData.protectCourseContent = sp.courseContent;
    }

    const config = await prisma.securityConfig.upsert({
      where: { id: "singleton" },
      update: updateData,
      create: { id: "singleton", ...updateData },
    });

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "SECURITY_CONFIG_UPDATED",
        entityType: "SecurityConfig",
        entityId: "singleton",
        metadata: JSON.parse(JSON.stringify(data)),
      },
    });

    return apiSuccess({
      config,
      screenProtection: extractScreenProtectionPolicy(config),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
