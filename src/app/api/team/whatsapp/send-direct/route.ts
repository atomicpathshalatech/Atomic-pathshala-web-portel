import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/db";
import { sanitizeIndianPhoneNumber, sendWhatsAppMessage } from "@/lib/whatsapp/provider";
import { queueWhatsAppMessage } from "@/lib/whatsapp/engine";
import { authorizationFor } from "@/lib/messaging/send-gate";
import { WhatsAppMessageType } from "@prisma/client";

export const dynamic = "force-dynamic";

const sendDirectSchema = z.object({
  studentId: z.string().optional(),
  phone: z.string().optional(),
  templateName: z.string().trim().optional(),
  templateLang: z.string().trim().optional(),
  templateParams: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  bodyText: z.string().trim().min(1),
  mediaUrl: z.string().url().optional(),
  headerFormat: z.enum(["IMAGE", "VIDEO", "DOCUMENT"]).optional(),
  buttonUrlSuffix: z.string().trim().optional(),
  buttonIndex: z.number().int().min(0).max(9).optional(),
  previewOnly: z.boolean().optional(),
  dispatchNow: z.boolean().optional(),
});

/**
 * Admin-only endpoint to preview or send a personalized WhatsApp message
 * (approved template or 24h-session text) to an individual student.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_MANAGE);

    const parsed = sendDirectSchema.parse(await request.json());

    let recipientName = "Student";
    let rawPhone = parsed.phone?.trim() || "";

    if (parsed.studentId) {
      const student = await prisma.student.findUnique({
        where: { id: parsed.studentId },
        select: { user: { select: { name: true, phone: true } } },
      });
      if (!student?.user?.phone) {
        return apiError("Student phone number not found", 404);
      }
      recipientName = student.user.name || "Student";
      rawPhone = student.user.phone;
    }

    const sanitized = sanitizeIndianPhoneNumber(rawPhone);
    if (!sanitized.isValid) {
      return apiError("Invalid recipient phone number", 400);
    }

    // Check opt-out preference
    const contact = await prisma.whatsAppContact.findUnique({
      where: { phone: sanitized.formattedE164 },
      select: { status: true },
    });
    if (contact?.status === "OPTED_OUT") {
      return apiError("Recipient has opted out of WhatsApp messages (STOP).", 400);
    }

    // Personalize {{name}} placeholder if present
    const personalizedBody = parsed.bodyText.replace(/\{\{\s*name\s*\}\}/gi, recipientName);
    const personalizedParams: Record<string, string> | undefined = parsed.templateParams
      ? Object.fromEntries(
          Object.entries(parsed.templateParams).map(([k, v]) => [
            k,
            String(v).replace(/\{\{\s*name\s*\}\}/gi, recipientName),
          ])
        )
      : undefined;

    // Enforce 24h customer service window for non-template session text messages
    if (!parsed.templateName) {
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recentInbound = await prisma.whatsAppInboundMessage.findFirst({
        where: {
          fromPhone: { contains: sanitized.cleanPhone },
          createdAt: { gte: since24h },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true },
      });
      if (!recentInbound) {
        return apiError(
          "Outside 24-hour customer service window. Provide an approved templateName to message this recipient.",
          400
        );
      }
    }

    if (parsed.previewOnly) {
      return apiSuccess({
        preview: {
          to: sanitized.formattedE164,
          recipientName,
          mode: parsed.templateName ? "TEMPLATE" : "SESSION_TEXT",
          templateName: parsed.templateName || null,
          templateParams: personalizedParams || null,
          bodyText: personalizedBody,
        },
      });
    }

    // Staff pressed Send on this single message — authorize it.
    const authorization = authorizationFor(session.user.id);

    const idempotencyKey = `direct:${session.user.id}:${sanitized.cleanPhone}:${Date.now()}`;
    const { queueItem } = await queueWhatsAppMessage({
      recipientPhone: sanitized.formattedE164,
      recipientName,
      messageType: WhatsAppMessageType.CUSTOM,
      templateName: parsed.templateName || null,
      templateData: personalizedParams || null,
      bodyText: personalizedBody,
      idempotencyKey,
      sendAuthorization: authorization,
      metadata: { triggeredBy: session.user.id, studentId: parsed.studentId || null },
    });

    if (parsed.dispatchNow && queueItem) {
      const dispatchRes = await sendWhatsAppMessage({
        to: sanitized.formattedE164,
        recipientName,
        templateName: parsed.templateName || undefined,
        templateLang: parsed.templateLang || undefined,
        templateParams: personalizedParams,
        bodyText: personalizedBody,
        mediaUrl: parsed.mediaUrl || undefined,
        headerFormat: parsed.headerFormat || undefined,
        buttonUrlSuffix: parsed.buttonUrlSuffix || undefined,
        buttonIndex: parsed.buttonIndex,
        idempotencyKey,
        sendAuthorization: authorization,
      });

      await prisma.whatsAppMessageQueue.update({
        where: { id: queueItem.id },
        data: {
          status: dispatchRes.success ? "SENT" : "FAILED",
          sentAt: dispatchRes.success ? new Date() : null,
          failedAt: dispatchRes.success ? null : new Date(),
          errorMessage: dispatchRes.error || null,
          providerResponse: {
            ...(dispatchRes.rawResponse && typeof dispatchRes.rawResponse === "object"
              ? dispatchRes.rawResponse
              : {}),
            messageId: dispatchRes.messageId,
          },
        },
      });

      return apiSuccess({
        accepted: dispatchRes.success,
        messageId: dispatchRes.messageId || null,
        deliveryStatus: dispatchRes.success ? "ACCEPTED_BY_PROVIDER" : "FAILED",
        error: dispatchRes.error || null,
      });
    }

    return apiSuccess({ queued: true, queueId: queueItem?.id });
  } catch (error) {
    return handleApiError(error);
  }
}
