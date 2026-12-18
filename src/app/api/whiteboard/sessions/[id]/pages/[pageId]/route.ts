import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import type { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { UnauthorizedError, ForbiddenError } from "@/lib/rbac/guard";
import { resolveWhiteboardAccess } from "@/lib/whiteboard/access";
import { whiteboardPageAutosaveSchema } from "@/lib/validation/whiteboard";
import { pushBoardUpdated } from "@/lib/whiteboard/board-mirror";
import { saveWhiteboardPage } from "@/lib/whiteboard/page-save";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { deleteFile, keyFromPublicUrl } from "@/lib/storage";

/**
 * Debounced autosave target. The teacher client (see the live-class UI's use
 * of canvas-engine.ts's onCommit hook) batches strokes in memory and calls
 * this on a short debounce plus on page-switch/unload — never per stroke or
 * per pointer move, per the spec's performance rules. Intentionally NOT
 * audit-logged: this fires dozens of times per class and isn't the kind of
 * accountable action audit logs are for (compare WHITEBOARD_SESSION_STARTED/
 * ENDED, which are logged).
 *
 * Also accepts an optional `background` — the Slide Theme (light/dark)
 * control routes through here rather than a separate endpoint, since it's
 * just another field on the same row. An *uploaded image* background goes
 * through .../pages/[pageId]/background instead (see that route), which is
 * why this one only ever treats `background` as a plain string swap, never
 * an upload — if the page previously pointed at an uploaded image and this
 * call replaces it with "light"/"dark", the now-orphaned object is cleaned
 * up the same way profile-photo/doubt-attachment replacements already are.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string; pageId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const access = await resolveWhiteboardAccess(session.user.id, params.id);
    if (!access || access.role !== "TEACHER") throw new ForbiddenError();

    const page = await prisma.whiteboardPage.findFirst({
      where: { id: params.pageId, sessionId: params.id },
    });
    if (!page) return apiError("Page not found", 404);

    const input = whiteboardPageAutosaveSchema.parse(await request.json());

    // Compare-and-set on the page version (src/lib/whiteboard/page-save.ts):
    // a save built on a stale version — an older request that arrived late,
    // or a second teacher tab — is rejected instead of overwriting newer strokes.
    const saved = await saveWhiteboardPage({
      sessionId: params.id,
      pageId: params.pageId,
      objects: input.objects as Prisma.InputJsonValue,
      background: input.background,
      baseVersion: input.baseVersion,
    });
    if (!saved.ok) {
      return apiError("The board changed since this save was prepared.", 409, {
        code: "BOARD_VERSION_CONFLICT",
        details: { currentVersion: saved.currentVersion },
      });
    }
    const updated = saved.page;

    if (input.background !== undefined && input.background !== page.background) {
      // A duplicated slide shares its PPT/PDF image with the original — the
      // file goes only when no other slide still shows it.
      const oldKey = keyFromPublicUrl(page.background);
      const stillUsed = oldKey
        ? await prisma.whiteboardPage.count({ where: { sessionId: params.id, background: page.background, id: { not: page.id } } })
        : 0;
      if (oldKey && stillUsed === 0) deleteFile(oldKey).catch(() => undefined);
    }

    // Board mirroring: only broadcast when this is the page students are
    // currently looking at — an edit on a page the teacher has since
    // navigated away from would just be a wasted signal (and a confusing
    // one, since /board always serves the *active* page, not this one).
    const wbSessionForBroadcast = await prisma.whiteboardSession.findUnique({
      where: { id: params.id },
      select: { activePageNumber: true },
    });
    if (wbSessionForBroadcast && wbSessionForBroadcast.activePageNumber === updated.pageNumber) {
      await pushBoardUpdated(params.id, updated.pageNumber, updated.version);
    }

    return apiSuccess({ page: updated });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Teacher-only. Deletes one page and renumbers the survivors back to a
 * contiguous 1..N range — every other page route (addPage's pageCount+1,
 * the prev/next toolbar controls, sessionId_pageNumber lookups) assumes no
 * gaps, so this can't just soft-delete and leave holes.
 *
 * The renumbering updates run in ascending original-pageNumber order with
 * strictly-decreasing-or-equal targets (idx+1). That ordering is what makes
 * it safe against the sessionId_pageNumber unique constraint inside a single
 * transaction: by the time any update writes target number T, whichever
 * page previously held T has either already been moved off it by an earlier
 * update in this same sequence, or T was vacated by the initial delete.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: { id: string; pageId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const access = await resolveWhiteboardAccess(session.user.id, params.id);
    if (!access || access.role !== "TEACHER") throw new ForbiddenError();

    const wbSession = await prisma.whiteboardSession.findUnique({ where: { id: params.id } });
    if (!wbSession) return apiError("Whiteboard session not found", 404);

    const page = await prisma.whiteboardPage.findFirst({
      where: { id: params.pageId, sessionId: params.id },
    });
    if (!page) return apiError("Page not found", 404);

    const pageCount = await prisma.whiteboardPage.count({ where: { sessionId: params.id } });
    if (pageCount <= 1) {
      return apiError("A live board needs at least one page — you can't delete the last one.", 400);
    }

    // The slide's PPT/PDF image is kept: a duplicate of this slide may still
    // show it, and Ctrl+Z brings a deleted slide back with the same image.

    const remaining = await prisma.whiteboardPage.findMany({
      where: { sessionId: params.id, id: { not: params.pageId } },
      select: { id: true, pageNumber: true, version: true },
      orderBy: { pageNumber: "asc" },
    });

    const newActivePageNumber = Math.max(
      1,
      wbSession.activePageNumber > page.pageNumber
        ? wbSession.activePageNumber - 1
        : Math.min(wbSession.activePageNumber, remaining.length)
    );

    const renumberOps = remaining
      .map((p, idx) => ({ id: p.id, from: p.pageNumber, to: idx + 1 }))
      .filter((p) => p.from !== p.to)
      .map((p) => prisma.whiteboardPage.update({ where: { id: p.id }, data: { pageNumber: p.to } }));

    await prisma.$transaction([
      prisma.whiteboardPage.delete({ where: { id: params.pageId } }),
      ...renumberOps,
      prisma.whiteboardSession.update({
        where: { id: params.id },
        data: { activePageNumber: newActivePageNumber },
      }),
    ]);

    const pages = remaining.map((p, idx) => ({ id: p.id, pageNumber: idx + 1, version: p.version }));
    const activePage = pages.find((p) => p.pageNumber === newActivePageNumber);
    void pushBoardUpdated(params.id, newActivePageNumber, activePage?.version ?? 0).catch(() => undefined);

    return apiSuccess({ pages, activePageNumber: newActivePageNumber });
  } catch (error) {
    return handleApiError(error);
  }
}
