import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import {
  ANIMATION_TYPES,
  generateAnimationStoryboard,
  listAnimationProjects,
} from "@/lib/ai-studio/animation/engine";

export const runtime = "nodejs";
export const maxDuration = 120;

const bodySchema = z.object({
  title: z.string().trim().min(2).max(200),
  animationType: z.enum(ANIMATION_TYPES),
  topic: z.string().trim().max(300).optional(),
  subject: z.string().trim().max(120).optional(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional(),
  sceneCount: z.number().int().min(2).max(8).optional(),
});

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const projects = await listAnimationProjects(session.user.id);
    return apiSuccess({ projects });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const body = bodySchema.parse(await req.json());
    const project = await generateAnimationStoryboard({
      title: body.title,
      animationType: body.animationType,
      topic: body.topic,
      subject: body.subject,
      aspectRatio: body.aspectRatio,
      sceneCount: body.sceneCount,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });
    return apiSuccess({ project }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
