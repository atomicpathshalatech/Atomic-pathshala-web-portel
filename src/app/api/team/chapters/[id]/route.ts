import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { chapterSchema } from "@/lib/validation/chapter";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { assertChapterAccess } from "@/lib/chapters/access";
import { teamRecordedLectureFilter } from "@/lib/recorded-lectures/visibility";

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    await requirePermission(session?.user?.id, PERMISSIONS.CHAPTER_READ);
    await assertChapterAccess(session?.user?.id ?? "", params.id, "read");
    const recordedLectures = await teamRecordedLectureFilter(session?.user?.id);

    const chapter = await prisma.chapter.findUnique({
      where: { id: params.id },
      include: {
        subject: { include: { course: true } },
        lectures: { where: { isDeleted: false, deletedAt: null, ...recordedLectures }, orderBy: { order: "asc" }, include: { teacher: { include: { user: { select: { name: true } } } } } },
        dpps: { orderBy: { level: "asc" } },
        tests: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!chapter || chapter.isDeleted || chapter.deletedAt) return apiError("Chapter not found", 404);

    return apiSuccess({ chapter });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CHAPTER_UPDATE);
    await assertChapterAccess(session?.user?.id ?? "", params.id, "write");

    const existing = await prisma.chapter.findUnique({ where: { id: params.id } });
    if (!existing || existing.isDeleted) return apiError("Chapter not found", 404);

    const data = chapterSchema.partial().parse(await request.json());

    if (data.subjectId) {
      const subject = await prisma.subject.findUnique({
        where: { id: data.subjectId },
        include: { course: true },
      });
      if (!subject) return apiError("Subject not found", 404);
      if (data.courseId && subject.courseId !== data.courseId) {
        return apiError("The selected Subject does not belong to the selected Course/Exam", 400);
      }
    }

    const chapter = await prisma.chapter.update({
      where: { id: params.id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.subjectId !== undefined ? { subjectId: data.subjectId } : {}),
        ...(data.medium !== undefined ? { medium: data.medium } : {}),
        ...(data.order !== undefined ? { order: data.order } : {}),
        ...(data.description !== undefined ? { description: data.description || null } : {}),
        ...(data.learningObjectives !== undefined ? { learningObjectives: data.learningObjectives || null } : {}),
        ...(data.prerequisites !== undefined ? { prerequisites: data.prerequisites || null } : {}),
      },
      include: {
        subject: { include: { course: true } },
      },
    });

    return apiSuccess({ chapter });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Delete a chapter.
 *
 * Two modes:
 *   normal          - refuses while the chapter is live (PUBLISHED/SUBMITTED/
 *                     UNDER_REVIEW/APPROVED) or still holds lectures, DPPs or
 *                     tests. These are workflow rails, not database limits.
 *   ?force=1        - skips those rails. Gated by the same CHAPTER_DELETE
 *                     permission, which only ADMIN and FOUNDER
 *                     hold (see ROLE_PERMISSIONS), so this is not a hole an
 *                     ordinary content role can walk through.
 *
 * Force deletion is NOT a content wipe. Lectures, DPPs, tests and batch
 * schedules are declared `onDelete: SetNull` against Chapter, so they survive
 * with `chapterId = null` and can be re-attached; only the chapter's own
 * reviews and notices cascade away with it. Worth knowing before assuming
 * force is the destructive option - it detaches, it does not erase.
 */
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CHAPTER_DELETE);
    await assertChapterAccess(session?.user?.id ?? "", params.id, "write");

    const force = request.nextUrl.searchParams.get("force") === "1";

    const { softDeleteChapter } = await import("@/lib/academic/deletion-service");
    const result = await softDeleteChapter(params.id, session.user.id, { force });
    if (!result.ok) {
      return apiError(result.error || "Failed to delete chapter", result.status || 400);
    }

    return apiSuccess({
      deleted: true,
      softDeleted: true,
      forced: force,
      lecturesArchived: result.lecturesArchived,
      schedulesDeleted: result.schedulesDeleted,
      schedulesCancelled: result.schedulesCancelled,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
