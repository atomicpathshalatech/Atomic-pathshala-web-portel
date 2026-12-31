import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { sanitizeIndianPhoneNumber } from "@/lib/whatsapp/provider";

export const dynamic = "force-dynamic";

/**
 * Phase 3 — build WhatsApp contacts from EXISTING students. A registered
 * student counts as opted-in (consentSource = REGISTRATION). New numbers are
 * created; numbers that already exist are linked to the student and given a
 * consent record if they had none. Nothing is ever removed, and an opted-out
 * contact is never flipped back on.
 *
 * POST { dryRun?: boolean, studentClass?: string }
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CONTACT_MANAGE);

    const body = await req.json().catch(() => ({}));
    const dryRun: boolean = !!body.dryRun;
    const studentClass: string | null = body.studentClass || null;

    const students = await prisma.student.findMany({
      where: {
        ...(studentClass ? { class: studentClass } : {}),
        user: { phone: { not: null } },
      },
      select: {
        id: true,
        class: true,
        user: { select: { name: true, phone: true } },
      },
    });

    // Validate + dedupe by phone.
    const byPhone = new Map<string, { studentId: string; name: string; phone: string; cleanPhone: string }>();
    let invalid = 0;
    for (const s of students) {
      const raw = s.user?.phone || "";
      const san = sanitizeIndianPhoneNumber(raw);
      if (!san.isValid) {
        invalid++;
        continue;
      }
      if (byPhone.has(san.formattedE164)) continue; // keep first
      byPhone.set(san.formattedE164, {
        studentId: s.id,
        name: s.user?.name || "Student",
        phone: san.formattedE164,
        cleanPhone: san.cleanPhone,
      });
    }

    const phones = Array.from(byPhone.keys());
    const existing = await prisma.whatsAppContact.findMany({
      where: { phone: { in: phones } },
      select: { id: true, phone: true, studentId: true, consentSource: true },
    });
    const existingByPhone = new Map(existing.map((c) => [c.phone, c]));

    const toCreate = phones.filter((p) => !existingByPhone.has(p));
    const toLink = existing.filter((c) => !c.studentId || !c.consentSource);

    if (dryRun) {
      return apiSuccess({
        preview: true,
        matchedStudents: students.length,
        validPhones: phones.length,
        invalidPhones: invalid,
        newCount: toCreate.length,
        linkUpdateCount: toLink.length,
        sampleNew: toCreate.slice(0, 10).map((p) => {
          const r = byPhone.get(p)!;
          return { name: r.name, phone: r.phone };
        }),
      });
    }

    const now = new Date();
    let created = 0;
    const CHUNK = 500;
    const createRows = toCreate.map((p) => byPhone.get(p)!);
    for (let i = 0; i < createRows.length; i += CHUNK) {
      const chunk = createRows.slice(i, i + CHUNK);
      await prisma.whatsAppContact.createMany({
        data: chunk.map((r) => ({
          name: r.name,
          phone: r.phone,
          cleanPhone: r.cleanPhone,
          studentId: r.studentId,
          source: "STUDENT_SYNC" as const,
          consentSource: "REGISTRATION",
          consentAt: now,
        })),
        skipDuplicates: true,
      });
      created += chunk.length;
    }

    // Link existing contacts to their student + record registration consent.
    let linked = 0;
    for (const c of toLink) {
      const r = byPhone.get(c.phone);
      await prisma.whatsAppContact.update({
        where: { id: c.id },
        data: {
          ...(!c.studentId && r ? { studentId: r.studentId } : {}),
          ...(!c.consentSource ? { consentSource: "REGISTRATION", consentAt: now } : {}),
        },
      });
      linked++;
    }

    return apiSuccess({
      success: true,
      created,
      linked,
      invalidPhones: invalid,
      message: `Imported ${created} students as contacts, linked/updated ${linked} existing.`,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
