import "server-only";
import { prisma } from "@/lib/db";
import { buildMetaGraphUrl, getWhatsAppEnvConfig } from "./config";
import { getWhatsAppSettings } from "./settings";

/**
 * Phase 2 — Meta WhatsApp message-template sync.
 *
 * Reads the REAL approved templates (and their status) from Meta's Graph API
 * and stores a synced copy in `WhatsAppTemplate`. This replaces the three
 * hard-coded template names that used to live in the UI. We never invent
 * templates: if Meta is not configured, sync returns an honest error and the
 * stored copy is left untouched.
 *
 * Docs (checked Dec 2026):
 *  - GET /{WABA_ID}/message_templates?fields=name,status,category,language,components,quality_score
 *  - status: APPROVED | PENDING | REJECTED | PAUSED | DISABLED (only APPROVED is sendable)
 *  - quality_score.score: GREEN | YELLOW | RED | UNKNOWN
 */

export type TemplateStatus =
  | "APPROVED"
  | "PENDING"
  | "REJECTED"
  | "PAUSED"
  | "DISABLED"
  | string;

export interface MetaRawComponent {
  type: string; // HEADER | BODY | FOOTER | BUTTONS
  format?: string; // for HEADER: TEXT | IMAGE | VIDEO | DOCUMENT
  text?: string;
  buttons?: Array<Record<string, any>>;
  example?: Record<string, any>;
}

export interface MetaRawTemplate {
  id?: string;
  name: string;
  language: string;
  status: TemplateStatus;
  category?: string;
  quality_score?: { score?: string; date?: number };
  rejected_reason?: string;
  components?: MetaRawComponent[];
}

interface MetaCreds {
  ok: boolean;
  wabaId?: string;
  token?: string;
  reason?: string;
}

/**
 * Resolve the WhatsApp Business Account id + access token. Token prefers the DB
 * setting (same precedence the sender uses today); WABA id comes from env.
 * Phase 8 will surface which value wins (env vs DB) on the connection page.
 */
async function resolveMetaCreds(): Promise<MetaCreds> {
  const env = getWhatsAppEnvConfig();
  const settings = await getWhatsAppSettings();

  const token = (settings.apiKey && !/^\d+$/.test(settings.apiKey) ? settings.apiKey : null) || env.accessToken;
  const wabaId = env.businessAccountId;

  if (settings.provider === "MOCK") {
    return { ok: false, reason: "WhatsApp provider is set to MOCK — connect a Meta number to sync real templates." };
  }
  if (!wabaId) {
    return { ok: false, reason: "Missing WhatsApp Business Account ID (set WHATSAPP_BUSINESS_ACCOUNT_ID)." };
  }
  if (!token) {
    return { ok: false, reason: "Missing Meta access token (set WHATSAPP_ACCESS_TOKEN or the API key in Settings)." };
  }
  return { ok: true, wabaId, token };
}

/**
 * Fetch every template from Meta, following pagination.
 */
export async function fetchMetaTemplates(): Promise<
  { ok: true; templates: MetaRawTemplate[] } | { ok: false; error: string }
> {
  const creds = await resolveMetaCreds();
  if (!creds.ok) return { ok: false, error: creds.reason || "Meta is not configured." };

  const fields = "name,status,category,language,components,quality_score,rejected_reason";
  let url: string | null = buildMetaGraphUrl(
    `${creds.wabaId}/message_templates?fields=${encodeURIComponent(fields)}&limit=100`
  );

  const all: MetaRawTemplate[] = [];
  let guard = 0;

  try {
    while (url && guard < 25) {
      guard++;
      const res: Response = await fetch(url, {
        headers: { Authorization: `Bearer ${creds.token}` },
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || json.error) {
        const msg = json?.error?.message || `Meta returned HTTP ${res.status}`;
        return { ok: false, error: msg };
      }
      if (Array.isArray(json.data)) all.push(...json.data);
      url = json.paging?.next || null;
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || "Network error talking to Meta." };
  }

  return { ok: true, templates: all };
}

/**
 * Pull the human-readable bits out of Meta's component array for preview +
 * variable handling.
 */
export function extractTemplateMeta(components: MetaRawComponent[] | undefined) {
  let headerFormat: string | null = null;
  let bodyText: string | null = null;
  let footerText: string | null = null;
  let buttons: Array<Record<string, any>> | null = null;

  for (const c of components || []) {
    const type = (c.type || "").toUpperCase();
    if (type === "HEADER") headerFormat = (c.format || "TEXT").toUpperCase();
    else if (type === "BODY") bodyText = c.text || null;
    else if (type === "FOOTER") footerText = c.text || null;
    else if (type === "BUTTONS") buttons = c.buttons || null;
  }

  // Count {{1}} / {{name}} placeholders in the body.
  const vars = new Set<string>();
  if (bodyText) {
    const re = /\{\{\s*([\w]+)\s*\}\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(bodyText)) !== null) {
      if (m[1]) vars.add(m[1]);
    }
  }

  return {
    headerFormat: headerFormat || "NONE",
    bodyText,
    footerText,
    buttons,
    variableCount: vars.size,
  };
}

/**
 * Sync Meta templates into the local table. Additive/idempotent: upserts by
 * (name, language); never deletes, so a template that disappears from Meta is
 * left for an admin to review rather than silently removed.
 */
export async function syncTemplatesFromMeta(): Promise<
  { ok: true; synced: number; total: number } | { ok: false; error: string }
> {
  const fetched = await fetchMetaTemplates();
  if (!fetched.ok) return { ok: false, error: fetched.error };

  let synced = 0;
  for (const t of fetched.templates) {
    const meta = extractTemplateMeta(t.components);
    const data = {
      metaId: t.id || null,
      category: (t.category || "MARKETING").toUpperCase(),
      status: (t.status || "PENDING").toUpperCase(),
      qualityScore: t.quality_score?.score ? String(t.quality_score.score).toUpperCase() : null,
      headerFormat: meta.headerFormat,
      bodyText: meta.bodyText,
      footerText: meta.footerText,
      variableCount: meta.variableCount,
      buttonsJson: (meta.buttons as any) ?? undefined,
      components: (t.components as any) ?? undefined,
      rejectionReason: t.rejected_reason || null,
      syncedAt: new Date(),
    };

    await prisma.whatsAppTemplate.upsert({
      where: { name_language: { name: t.name, language: t.language || "en" } },
      update: data,
      create: { name: t.name, language: t.language || "en", ...data },
    });
    synced++;
  }

  return { ok: true, synced, total: fetched.templates.length };
}

/**
 * List the locally-synced templates for the builder UI.
 */
export async function listStoredTemplates(opts?: { approvedOnly?: boolean }) {
  return prisma.whatsAppTemplate.findMany({
    where: opts?.approvedOnly ? { status: "APPROVED" } : undefined,
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
}
