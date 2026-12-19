import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { renderAnimationStill, renderAnimationMotion } from "@/lib/ai-studio/animation/engine";

export const runtime = "nodejs";
export const maxDuration = 120;

const bodySchema = z
  .object({
    sceneId: z.string().trim().min(1),
    kind: z.enum(["STILL", "MOTION"]),
    provider: z.string().trim().max(40).optional(),
    model: z.string().trim().max(80).optional(),
  })
  .refine((b) => (b.kind === "MOTION" ? Boolean(b.provider && b.model) : true), {
    message: "A video provider and model are required to render motion.",
  });

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());

    if (body.kind === "STILL") {
      const result = await renderAnimationStill({
        projectId: params.id,
        sceneId: body.sceneId,
        userId: session.user.id,
        roleName: session.user.role ?? undefined,
      });
      return apiSuccess(result);
    }

    const result = await renderAnimationMotion({
      projectId: params.id,
      sceneId: body.sceneId,
      provider: body.provider!,
      model: body.model!,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err);
  }
}
