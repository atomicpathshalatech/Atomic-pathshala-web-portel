import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { analyzeTextQuality } from "@/lib/ai-studio/authenticity/text-engine";

const analyzeSchema = z.object({
  text: z.string().min(5, "Please enter at least 5 characters to analyze.").max(40000),
  contentType: z.string().optional(),
  targetAudience: z.string().optional(),
  language: z.string().optional(),
  brandStyleProfileId: z.string().optional().nullable(),
  preferredProvider: z.string().optional(),
  preferredModel: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const body = analyzeSchema.parse(await req.json());
    const result = await analyzeTextQuality({
      ...body,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });

    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err);
  }
}
