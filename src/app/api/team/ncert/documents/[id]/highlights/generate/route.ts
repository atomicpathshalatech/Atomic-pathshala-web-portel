import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/prisma";
import { runHighlightBatch } from "@/lib/ai-ncert-highlights";
import { StudioProviderError } from "@/lib/ai-studio";

// One budget-gated AI call per page — allow a long inline run.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    fromPage: z.number().int().positive().optional(),
    toPage: z.number().int().positive().optional(),
  })
  .refine((v) => v.fromPage === undefined || v.toPage === undefined || v.toPage >= v.fromPage, {
    message: "toPage must be >= fromPage",
  });

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE);

    const documentId = params.id;
    const document = await prisma.ncertDocument.findUnique({
      where: { id: documentId },
      select: { id: true },
    });
    if (!document) return apiError("NCERT document not found", 404);

    const raw = await request.json().catch(() => ({}));
    const { fromPage, toPage } = bodySchema.parse(raw ?? {});

    const summary = await runHighlightBatch({
      documentId,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
      fromPage,
      toPage,
    });

    return apiSuccess(summary);
  } catch (error) {
    // Budget / provider-config failures are expected, user-actionable states —
    // surface them with a clear status instead of a generic 500.
    if (error instanceof StudioProviderError) {
      const status = error.code === "BUDGET_EXCEEDED" ? 429 : 503;
      return apiError(error.message, status, { code: error.code });
    }
    return handleApiError(error);
  }
}
