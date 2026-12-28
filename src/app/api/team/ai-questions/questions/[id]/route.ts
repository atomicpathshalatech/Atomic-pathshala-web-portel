import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

export const runtime = "nodejs";

/**
 * Remove a generated question from the generation deck. This deletes only the
 * AI-generation row — a question already saved to the Question Bank (draft) keeps
 * its canonical record; we just unlink the deck entry so the admin can discard it.
 */
export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_CREATE);

    const id = params.id;
    if (!id) return apiError("Question id is required.", 400);

    const existing = await prisma.aiGeneratedQuestion.findUnique({ where: { id }, select: { id: true } });
    if (!existing) return apiError("Question not found.", 404);

    await prisma.aiGeneratedQuestion.delete({ where: { id } });
    return apiSuccess({ deleted: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
