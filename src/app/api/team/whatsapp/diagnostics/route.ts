import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/db";
import { getWhatsAppSettings } from "@/lib/whatsapp/settings";
import {
  buildMetaGraphUrl,
  getWhatsAppEnvConfig,
  maskSecret,
  validateMandatoryMetaConfig,
} from "@/lib/whatsapp/config";

export const dynamic = "force-dynamic";

type CheckStatus = "PASS" | "FAIL" | "WARNING" | "BLOCKED";

interface DiagnosticCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  meta?: Record<string, unknown>;
}

async function runWhatsAppDiagnostics() {
  const envCfg = getWhatsAppEnvConfig();
  const settings = await getWhatsAppSettings();
  const phoneNumberId = settings.phoneNumberId || envCfg.phoneNumberId;
  const accessToken =
    (settings.apiKey && !/^\d+$/.test(settings.apiKey) ? settings.apiKey : null) ||
    envCfg.accessToken;
  const wabaId = envCfg.businessAccountId;

  const checks: DiagnosticCheck[] = [];
  const validation = validateMandatoryMetaConfig({
    ...envCfg,
    phoneNumberId,
    accessToken,
  });

  // 1. Mandatory environment / settings
  if (!validation.valid) {
    checks.push({
      id: "mandatory_credentials",
      label: "Mandatory Credentials (Phone Number ID & Access Token)",
      status: "BLOCKED",
      detail: `Missing required credentials: ${validation.missingMandatory.join(", ")}`,
      meta: {
        provider: settings.provider || envCfg.provider,
        phoneNumberIdMasked: maskSecret(phoneNumberId),
        accessTokenMasked: maskSecret(accessToken),
      },
    });
  } else {
    checks.push({
      id: "mandatory_credentials",
      label: "Mandatory Credentials (Phone Number ID & Access Token)",
      status: "PASS",
      detail: "Phone Number ID and Access Token are configured.",
      meta: {
        provider: settings.provider || envCfg.provider,
        phoneNumberIdMasked: maskSecret(phoneNumberId),
        accessTokenMasked: maskSecret(accessToken),
      },
    });
  }

  // 2. Graph API version
  checks.push({
    id: "graph_api_version",
    label: "Meta Graph API Version",
    status: /^v\d+\.\d+$/.test(envCfg.graphApiVersion) ? "PASS" : "WARNING",
    detail: `Configured version: ${envCfg.graphApiVersion}`,
    meta: { version: envCfg.graphApiVersion },
  });

  // 3. Webhook verification & HMAC signature config
  checks.push({
    id: "webhook_security",
    label: "Webhook Verify Token & App Secret (X-Hub-Signature-256)",
    status: envCfg.webhookVerifyToken && envCfg.appSecret ? "PASS" : "WARNING",
    detail:
      envCfg.webhookVerifyToken && envCfg.appSecret
        ? "Webhook verify token and app secret are both configured."
        : `Missing optional/recommended webhook vars: ${
            [
              !envCfg.webhookVerifyToken && "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
              !envCfg.appSecret && "WHATSAPP_APP_SECRET / META_APP_SECRET",
            ]
              .filter(Boolean)
              .join(", ")
          }`,
    meta: {
      hasVerifyToken: Boolean(envCfg.webhookVerifyToken),
      hasAppSecret: Boolean(envCfg.appSecret),
      webhookPath: "/api/webhooks/whatsapp",
    },
  });

  // 4. Live Meta API checks (only if credentials exist)
  if (!accessToken || !phoneNumberId) {
    checks.push({
      id: "token_validity_and_permissions",
      label: "Access Token Validity & Permissions",
      status: "BLOCKED",
      detail: "Skipped: WHATSAPP_ACCESS_TOKEN is not configured.",
    });
    checks.push({
      id: "phone_number_id_check",
      label: "Phone Number ID & Registration Status",
      status: "BLOCKED",
      detail: "Skipped: WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is missing.",
    });
    checks.push({
      id: "waba_access",
      label: "WhatsApp Business Account (WABA) Association",
      status: "BLOCKED",
      detail: "Skipped: Access token not configured.",
    });
  } else {
    // 4a. Token permissions
    try {
      const permRes = await fetch(buildMetaGraphUrl("me/permissions", envCfg.graphApiVersion), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const permJson = await permRes.json().catch(() => ({}));
      if (!permRes.ok || permJson.error) {
        checks.push({
          id: "token_validity_and_permissions",
          label: "Access Token Validity & Permissions",
          status: "FAIL",
          detail: permJson.error?.message || `HTTP ${permRes.status}`,
          meta: { code: permJson.error?.code, subcode: permJson.error?.error_subcode },
        });
      } else {
        const granted = Array.isArray(permJson.data)
          ? permJson.data
              .filter((p: any) => p.status === "granted")
              .map((p: any) => String(p.permission))
          : [];
        const hasMessaging = granted.includes("whatsapp_business_messaging");
        const hasManagement = granted.includes("whatsapp_business_management");
        checks.push({
          id: "token_validity_and_permissions",
          label: "Access Token Validity & Permissions",
          status: hasMessaging && hasManagement ? "PASS" : granted.length > 0 ? "WARNING" : "PASS",
          detail:
            granted.length > 0
              ? `Granted permissions: ${granted.join(", ")}`
              : "Token accepted by Graph API (System User token permissions not enumerated on /me/permissions).",
          meta: { hasMessaging, hasManagement, grantedCount: granted.length },
        });
      }
    } catch (err: any) {
      checks.push({
        id: "token_validity_and_permissions",
        label: "Access Token Validity & Permissions",
        status: "FAIL",
        detail: err?.message || "Network error checking token permissions",
      });
    }

    // 4b. Phone Number ID check
    try {
      const phoneUrl = buildMetaGraphUrl(
        `${phoneNumberId}?fields=verified_name,display_phone_number,quality_rating,code_verification_status,status`,
        envCfg.graphApiVersion
      );
      const phoneRes = await fetch(phoneUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const phoneJson = await phoneRes.json().catch(() => ({}));
      if (!phoneRes.ok || phoneJson.error) {
        checks.push({
          id: "phone_number_id_check",
          label: "Phone Number ID & Registration Status",
          status: "FAIL",
          detail: phoneJson.error?.message || `HTTP ${phoneRes.status}`,
          meta: { code: phoneJson.error?.code },
        });
      } else {
        checks.push({
          id: "phone_number_id_check",
          label: "Phone Number ID & Registration Status",
          status: "PASS",
          detail: `Verified Name: ${phoneJson.verified_name || "N/A"} (${phoneJson.display_phone_number || "N/A"}) · Quality: ${phoneJson.quality_rating || "N/A"}`,
          meta: {
            verifiedName: phoneJson.verified_name,
            displayPhoneNumber: phoneJson.display_phone_number,
            qualityRating: phoneJson.quality_rating,
            codeVerificationStatus: phoneJson.code_verification_status,
            status: phoneJson.status,
          },
        });
      }
    } catch (err: any) {
      checks.push({
        id: "phone_number_id_check",
        label: "Phone Number ID & Registration Status",
        status: "FAIL",
        detail: err?.message || "Network error checking Phone Number ID",
      });
    }

    // 4c. WABA association check
    if (!wabaId) {
      checks.push({
        id: "waba_access",
        label: "WhatsApp Business Account (WABA) Association",
        status: "WARNING",
        detail: "WHATSAPP_BUSINESS_ACCOUNT_ID is not set (required for template management).",
      });
    } else {
      try {
        const wabaUrl = buildMetaGraphUrl(
          `${wabaId}?fields=id,name,currency,timezone_id`,
          envCfg.graphApiVersion
        );
        const wabaRes = await fetch(wabaUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const wabaJson = await wabaRes.json().catch(() => ({}));
        if (!wabaRes.ok || wabaJson.error) {
          checks.push({
            id: "waba_access",
            label: "WhatsApp Business Account (WABA) Association",
            status: "FAIL",
            detail: wabaJson.error?.message || `HTTP ${wabaRes.status}`,
          });
        } else {
          checks.push({
            id: "waba_access",
            label: "WhatsApp Business Account (WABA) Association",
            status: "PASS",
            detail: `Connected to WABA "${wabaJson.name || wabaId}"`,
            meta: { id: wabaJson.id, name: wabaJson.name, currency: wabaJson.currency },
          });
        }
      } catch (err: any) {
        checks.push({
          id: "waba_access",
          label: "WhatsApp Business Account (WABA) Association",
          status: "FAIL",
          detail: err?.message || "Network error checking WABA",
        });
      }
    }
  }

  // 5. Database & queue health
  try {
    const [queueGroups, contactGroups] = await Promise.all([
      prisma.whatsAppMessageQueue.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.whatsAppContact.groupBy({ by: ["status"], _count: { _all: true } }),
    ]);
    checks.push({
      id: "database_queue_health",
      label: "Database & Messaging Queue Health",
      status: "PASS",
      detail: "WhatsApp database tables and queue are accessible.",
      meta: {
        queueByStatus: Object.fromEntries(queueGroups.map((g) => [g.status, g._count._all])),
        contactsByStatus: Object.fromEntries(contactGroups.map((g) => [g.status, g._count._all])),
      },
    });
  } catch (err: any) {
    checks.push({
      id: "database_queue_health",
      label: "Database & Messaging Queue Health",
      status: "FAIL",
      detail: err?.message || "Database query failed",
    });
  }

  const overallStatus: CheckStatus = checks.some((c) => c.status === "FAIL")
    ? "FAIL"
    : checks.some((c) => c.status === "BLOCKED")
      ? "BLOCKED"
      : checks.some((c) => c.status === "WARNING")
        ? "WARNING"
        : "PASS";

  return { overallStatus, checkedAt: new Date().toISOString(), checks };
}

export async function GET(_req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const report = await runWhatsAppDiagnostics();
    return apiSuccess(report);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(_req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_MANAGE);

    const report = await runWhatsAppDiagnostics();
    return apiSuccess(report);
  } catch (error) {
    return handleApiError(error);
  }
}
