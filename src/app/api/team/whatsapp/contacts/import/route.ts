import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { sanitizeIndianPhoneNumber } from "@/lib/whatsapp/provider";

export const dynamic = "force-dynamic";

interface ImportRow {
  name?: string;
  phone: string;
  email?: string;
  tags?: string[];
  batchId?: string;
}

const CONSENT_SOURCES = ["REGISTRATION", "ENQUIRY", "EVENT_FORM", "WEBSITE", "IMPORT", "MANUAL", "OTHER"];

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CONTACT_MANAGE);

    const body = await req.json();
    const { rows, dryRun = false, defaultTags = [], defaultBatchId = null } = body;
    const consentSource: string = CONSENT_SOURCES.includes(body.consentSource) ? body.consentSource : "IMPORT";

    if (!Array.isArray(rows) || rows.length === 0) {
      return apiError("No contact rows provided for import", 400);
    }
    if (rows.length > 5000) {
      return apiError("Maximum 5,000 contacts per batch import", 400);
    }

    // Step 1: validate + dedupe within the submitted payload.
    const validRows: Array<{
      name: string;
      phone: string;
      cleanPhone: string;
      email: string | null;
      tags: string[];
      batchId: string | null;
    }> = [];
    const invalidRows: Array<{ row: any; reason: string }> = [];
    const seenPhonesInBatch = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const row: ImportRow = rows[i];
      const rawPhone = String(row.phone || "").trim();
      if (!rawPhone) {
        invalidRows.push({ row, reason: "Missing phone number" });
        continue;
      }
      const { isValid, cleanPhone, formattedE164 } = sanitizeIndianPhoneNumber(rawPhone);
      if (!isValid) {
        invalidRows.push({ row, reason: `Invalid Indian phone number: ${rawPhone}` });
        continue;
      }
      if (seenPhonesInBatch.has(formattedE164)) {
        invalidRows.push({ row, reason: `Duplicate phone number in import batch: ${formattedE164}` });
        continue;
      }
      seenPhonesInBatch.add(formattedE164);

      const combinedTags = Array.from(
        new Set([...(Array.isArray(row.tags) ? row.tags : []), ...(Array.isArray(defaultTags) ? defaultTags : [])])
      )
        .map((t) => String(t).trim())
        .filter(Boolean);

      validRows.push({
        name: (row.name || "Contact").trim(),
        phone: formattedE164,
        cleanPhone,
        email: row.email?.trim() || null,
        tags: combinedTags,
        batchId: row.batchId || defaultBatchId || null,
      });
    }

    // Step 2: look up existing contacts (with the fields we may merge into).
    const candidatePhones = validRows.map((r) => r.phone);
    const existing = await prisma.whatsAppContact.findMany({
      where: { phone: { in: candidatePhones } },
      select: { id: true, phone: true, tags: true, batchId: true, status: true, consentSource: true },
    });
    const existingByPhone = new Map(existing.map((c) => [c.phone, c]));

    const newRows = validRows.filter((r) => !existingByPhone.has(r.phone));

    // Work out which existing contacts actually need a change (new tags, a batch
    // to fill, or a consent record to add). We NEVER remove a tag, never clobber
    // an existing batch, and never flip an opted-out contact back on.
    const updates: Array<{ id: string; tags?: string[]; batchId?: string; setConsent: boolean }> = [];
    for (const r of validRows) {
      const ex = existingByPhone.get(r.phone);
      if (!ex) continue;
      const mergedTags = Array.from(new Set([...(ex.tags || []), ...r.tags]));
      const tagsChanged = mergedTags.length !== (ex.tags?.length || 0);
      const fillBatch = !ex.batchId && r.batchId ? r.batchId : undefined;
      const setConsent = !ex.consentSource; // only record consent if none yet
      if (tagsChanged || fillBatch || setConsent) {
        updates.push({
          id: ex.id,
          ...(tagsChanged ? { tags: mergedTags } : {}),
          ...(fillBatch ? { batchId: fillBatch } : {}),
          setConsent,
        });
      }
    }

    if (dryRun) {
      return apiSuccess({
        preview: true,
        totalRows: rows.length,
        validCount: validRows.length,
        newCount: newRows.length,
        updateCount: updates.length,
        existingUnchanged: existing.length - updates.length,
        invalidCount: invalidRows.length,
        consentSource,
        sampleNew: newRows.slice(0, 10).map((r) => ({ name: r.name, phone: r.phone, tags: r.tags })),
        invalidRows: invalidRows.slice(0, 20),
      });
    }

    // Step 3: insert new contacts (chunked) with the recorded permission.
    const now = new Date();
    let insertedCount = 0;
    const CHUNK_SIZE = 500;
    for (let i = 0; i < newRows.length; i += CHUNK_SIZE) {
      const chunk = newRows.slice(i, i + CHUNK_SIZE);
      await prisma.whatsAppContact.createMany({
        data: chunk.map((r) => ({
          name: r.name,
          phone: r.phone,
          cleanPhone: r.cleanPhone,
          email: r.email,
          tags: r.tags,
          batchId: r.batchId,
          source: "CSV_IMPORT" as const,
          consentSource,
          consentAt: now,
        })),
        skipDuplicates: true,
      });
      insertedCount += chunk.length;
    }

    // Step 4: merge into existing contacts (never removes anything).
    let updatedCount = 0;
    for (const u of updates) {
      await prisma.whatsAppContact.update({
        where: { id: u.id },
        data: {
          ...(u.tags ? { tags: u.tags } : {}),
          ...(u.batchId ? { batchId: u.batchId } : {}),
          ...(u.setConsent ? { consentSource, consentAt: now } : {}),
        },
      });
      updatedCount++;
    }

    return apiSuccess({
      success: true,
      totalRows: rows.length,
      insertedCount,
      updatedCount,
      invalidCount: invalidRows.length,
      message: `Imported ${insertedCount} new, updated ${updatedCount} existing, ${invalidRows.length} invalid.`,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
