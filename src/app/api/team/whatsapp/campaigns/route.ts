import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { computeAudience } from "@/lib/whatsapp/audience";

export const dynamic = "force-dynamic";

const VALID_CHANNELS = ["WHATSAPP", "EMAIL", "SMS"];
const VALID_TYPES = ["TEST_SERIES", "EVENT", "CLASS_SCHEDULE", "OFFER", "NOTICE"];

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const searchParams = req.nextUrl.searchParams;
    const status = searchParams.get("status");

    const campaigns = await prisma.whatsAppCampaign.findMany({
      where: status ? { status: status as any } : undefined,
      include: {
        batch: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { recipients: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return apiSuccess({ campaigns });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CAMPAIGN_MANAGE);

    const body = await req.json();
    const {
      name,
      description,
      templateName,
      templateParams,
      templateLanguage,
      campaignType,
      channels,
      messageText,
      mediaUrl,
      buttonText,
      buttonUrl,
      targetBatchId,
      targetClass,
      targetTags,
      pastedNumbers,
      scheduledAt,
    } = body;

    if (!name || !String(name).trim()) {
      return apiError("Campaign name is required", 400);
    }

    const cleanChannels: string[] = Array.isArray(channels)
      ? channels.filter((c: string) => VALID_CHANNELS.includes(c))
      : ["WHATSAPP"];
    if (cleanChannels.length === 0) {
      return apiError("Pick at least one channel (WhatsApp, Email or SMS)", 400);
    }

    // WhatsApp needs an approved template to reach contacts outside the 24h window.
    if (cleanChannels.includes("WHATSAPP") && (!templateName || !String(templateName).trim())) {
      return apiError("A WhatsApp campaign needs an approved template", 400);
    }

    if (campaignType && !VALID_TYPES.includes(campaignType)) {
      return apiError("Invalid campaign type", 400);
    }

    // Honest audience count (unique, deliverable, opted-out excluded).
    const counts = await computeAudience({
      batchId: targetBatchId || null,
      studentClass: targetClass || null,
      tags: Array.isArray(targetTags) ? targetTags : null,
      pastedNumbers: typeof pastedNumbers === "string" ? pastedNumbers : null,
    });

    const campaign = await prisma.whatsAppCampaign.create({
      data: {
        name: String(name).trim(),
        description: description?.trim() || null,
        templateName: (templateName ? String(templateName).trim() : ""),
        templateParams: templateParams || {},
        templateLanguage: templateLanguage || "en",
        campaignType: campaignType || null,
        channels: cleanChannels,
        messageText: messageText?.trim() || null,
        mediaUrl: mediaUrl?.trim() || null,
        buttonText: buttonText?.trim() || null,
        buttonUrl: buttonUrl?.trim() || null,
        targetBatchId: targetBatchId || null,
        targetClass: targetClass || null,
        targetTags: Array.isArray(targetTags) ? targetTags : [],
        pastedNumbers: typeof pastedNumbers === "string" && pastedNumbers.trim() ? pastedNumbers : null,
        totalAudience: counts.totalDeliverable,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        createdById: session.user.id,
      },
      include: {
        batch: { select: { id: true, name: true } },
      },
    });

    return apiSuccess({ campaign, audience: counts }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
