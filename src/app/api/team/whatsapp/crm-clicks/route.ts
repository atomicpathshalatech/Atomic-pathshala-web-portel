import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";

export const dynamic = "force-dynamic";

/**
 * Phase 6 — the "Clicked a link" CRM view.
 * GET ?range=today|7d|all&campaignId=...
 * Lists recipients who opened a tracked link, with the matched lead's class,
 * assigned counsellor and status, ready for Call / WhatsApp.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const url = new URL(req.url);
    const range = url.searchParams.get("range") || "7d";
    const campaignId = url.searchParams.get("campaignId") || undefined;

    let since: Date | undefined;
    if (range === "today") {
      since = new Date();
      since.setHours(0, 0, 0, 0);
    } else if (range === "7d") {
      since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    }

    const recipients = await prisma.whatsAppCampaignRecipient.findMany({
      where: {
        clickCount: { gt: 0 },
        ...(campaignId ? { campaignId } : {}),
        ...(since ? { lastClickAt: { gte: since } } : {}),
      },
      select: {
        id: true,
        name: true,
        phone: true,
        clickCount: true,
        firstClickAt: true,
        lastClickAt: true,
        leadId: true,
        campaign: { select: { id: true, name: true } },
      },
      orderBy: { lastClickAt: "desc" },
      take: 500,
    });

    // Join leads (leadId is a scalar id, not an FK relation).
    const leadIds = Array.from(new Set(recipients.map((r) => r.leadId).filter(Boolean))) as string[];
    const leads = leadIds.length
      ? await prisma.cRMLead.findMany({
          where: { id: { in: leadIds } },
          select: {
            id: true,
            studentClass: true,
            status: true,
            priority: true,
            assignedUserId: true,
            assignedUser: { select: { id: true, name: true } },
          },
        })
      : [];
    const leadById = new Map(leads.map((l) => [l.id, l]));

    const rows = recipients.map((r) => {
      const lead = r.leadId ? leadById.get(r.leadId) : undefined;
      return {
        recipientId: r.id,
        name: r.name,
        phone: r.phone,
        clickCount: r.clickCount,
        firstClickAt: r.firstClickAt,
        lastClickAt: r.lastClickAt,
        campaignId: r.campaign?.id || null,
        campaignName: r.campaign?.name || null,
        leadId: r.leadId,
        studentClass: lead?.studentClass || null,
        leadStatus: lead?.status || null,
        leadPriority: lead?.priority || null,
        counsellor: lead?.assignedUser?.name || null,
      };
    });

    return apiSuccess({ rows, count: rows.length });
  } catch (err) {
    return handleApiError(err);
  }
}
