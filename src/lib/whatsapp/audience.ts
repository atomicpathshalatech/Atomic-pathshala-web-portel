import "server-only";
import { prisma } from "@/lib/db";
import { sanitizeIndianPhoneNumber } from "./provider";
import { hasPermission, classifyRecipient } from "./audience-core";

/**
 * Phase 2 — resolve a campaign audience from the builder's selectors and report
 * honest counts: how many numbers are valid & deliverable, how many are
 * duplicates, how many have opted out, and (where we can tell) how many have no
 * recorded permission. Opted-out contacts are always excluded.
 *
 * Permission (opt-in) tracking proper arrives in Phase 3; until then we flag
 * `permissionTracked: false` so the UI can show "—" instead of a false zero.
 */
export interface AudienceSpec {
  batchId?: string | null;
  studentClass?: string | null;
  tags?: string[] | null;
  pastedNumbers?: string | null; // raw text: newline / comma / space separated
}

export interface AudienceCounts {
  valid: number;            // unique, deliverable (active, not opted-out)
  duplicate: number;        // numbers that appeared more than once
  optedOut: number;         // matched contacts who opted out (excluded)
  invalid: number;          // pasted entries that are not valid Indian mobiles
  noPermission: number;     // best-effort (0 until Phase 3 opt-in tracking)
  permissionTracked: boolean;
  totalDeliverable: number;
  isEveryone: boolean;      // no filter at all → every active contact
  sample: { name: string; phone: string }[];
}

export function parsePastedNumbers(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function computeAudience(spec: AudienceSpec): Promise<AudienceCounts> {
  const hasContactFilter = !!(
    spec.batchId ||
    spec.studentClass ||
    (spec.tags && spec.tags.length)
  );
  const pasted = parsePastedNumbers(spec.pastedNumbers);
  const hasPaste = pasted.length > 0;
  const isEveryone = !hasContactFilter && !hasPaste;

  const contactWhere: any = {};
  if (spec.batchId) contactWhere.batchId = spec.batchId;
  if (spec.studentClass) contactWhere.student = { class: spec.studentClass };
  if (spec.tags && spec.tags.length) contactWhere.tags = { hasSome: spec.tags };

  // When "everyone", match all contacts (no where). Otherwise only when a
  // contact filter is set; a pure pasted list skips the contact query.
  const contacts =
    hasContactFilter || isEveryone
      ? await prisma.whatsAppContact.findMany({
          where: contactWhere,
          select: {
            name: true,
            phone: true,
            cleanPhone: true,
            status: true,
            consentSource: true,
            studentId: true,
          },
        })
      : [];

  const byPhone = new Map<
    string,
    { name: string; phone: string; status: string; fromContact: boolean; permission: boolean }
  >();
  let duplicate = 0;

  for (const c of contacts) {
    const key = c.cleanPhone || sanitizeIndianPhoneNumber(c.phone).cleanPhone;
    if (!key) continue;
    if (byPhone.has(key)) {
      duplicate++;
      continue;
    }
    // Permission = an explicit consent record OR a linked student (registration).
    const permission = hasPermission(c);
    byPhone.set(key, { name: c.name, phone: c.phone, status: c.status, fromContact: true, permission });
  }

  let invalid = 0;
  for (const raw of pasted) {
    const s = sanitizeIndianPhoneNumber(raw);
    if (!s.isValid) {
      invalid++;
      continue;
    }
    if (byPhone.has(s.cleanPhone)) {
      duplicate++;
      continue;
    }
    // A pasted number not already a contact has no stored opt-in.
    byPhone.set(s.cleanPhone, {
      name: "",
      phone: s.formattedE164,
      status: "ACTIVE",
      fromContact: false,
      permission: false,
    });
  }

  let valid = 0;
  let optedOut = 0;
  let noPermission = 0;
  const sample: { name: string; phone: string }[] = [];
  for (const [, v] of byPhone) {
    const cls = classifyRecipient(v);
    if (cls === "optedOut") {
      optedOut++;
      continue;
    }
    if (cls === "invalid") continue;
    if (cls === "noPermission") {
      // Stays in the list, but cannot receive promotions (Meta needs opt-in).
      noPermission++;
      continue;
    }
    valid++;
    if (sample.length < 8) sample.push({ name: v.name || maskPhone(v.phone), phone: maskPhone(v.phone) });
  }

  return {
    valid,
    duplicate,
    optedOut,
    invalid,
    noPermission,
    permissionTracked: true,
    totalDeliverable: valid,
    isEveryone,
    sample,
  };
}

/** Hide the middle of a number so previews never leak full phone numbers. */
function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 7) return phone;
  return `${phone.slice(0, phone.length - 7)}${d.slice(-7, -5)}xxx${d.slice(-2)}`;
}
