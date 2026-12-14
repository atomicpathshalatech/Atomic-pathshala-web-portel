import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { getWhatsAppSettings, updateWhatsAppSettings } from "@/lib/whatsapp/settings";
import { maskSecret } from "@/lib/whatsapp/config";
import type { WhatsAppAutomationSettingsData } from "@/lib/whatsapp/types";

export const dynamic = "force-dynamic";

function sanitizeSettingsResponse(s: WhatsAppAutomationSettingsData) {
  return {
    ...s,
    apiKey: undefined,
    apiSecret: undefined,
    hasApiKey: Boolean(s.apiKey),
    maskedApiKey: maskSecret(s.apiKey),
    hasApiSecret: Boolean(s.apiSecret),
    maskedApiSecret: maskSecret(s.apiSecret),
  };
}

export async function GET(_req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const settings = await getWhatsAppSettings();
    return apiSuccess({ settings: sanitizeSettingsResponse(settings) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_MANAGE);

    const body = await req.json();
    const payload = { ...body };
    // Never overwrite real secrets with masked placeholders
    if (typeof payload.apiKey === "string" && (payload.apiKey.includes("...") || !payload.apiKey.trim())) {
      delete payload.apiKey;
    }
    if (typeof payload.apiSecret === "string" && (payload.apiSecret.includes("...") || !payload.apiSecret.trim())) {
      delete payload.apiSecret;
    }

    const updated = await updateWhatsAppSettings(payload, session.user.id);
    return apiSuccess({
      settings: sanitizeSettingsResponse(updated),
      message: "Settings updated successfully",
    });
  } catch (error) {
    return handleApiError(error);
  }
}
