import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeReferenceVideo, listReferenceBriefs } from "@/lib/ai-studio/reference/engine";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z
  .object({
    sourceType: z.enum(["URL", "MANUAL"]),
    sourceUrl: z.string().trim().url().max(500).optional(),
    sourceLabel: z.string().trim().max(200).optional(),
    manualNotes: z.string().max(20000).optional(),
    topic: z.string().trim().max(300).optional(),
  })
  .refine((b) => (b.sourceType === "URL" ? Boolean(b.sourceUrl) : Boolean(b.manualNotes)), {
    message: "A reference URL (for URL) or notes (for MANUAL) are required.",
  });

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_RESEARCH);

    const briefs = await listReferenceBriefs(session.user.id);
    return apiSuccess({ briefs });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_RESEARCH);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());
    const brief = await analyzeReferenceVideo({
      sourceType: body.sourceType,
      sourceUrl: body.sourceUrl,
      sourceLabel: body.sourceLabel,
      manualNotes: body.manualNotes,
      topic: body.topic,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    return apiSuccess({ brief }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
