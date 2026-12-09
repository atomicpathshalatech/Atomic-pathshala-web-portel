import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { deleteR2Object } from "@/lib/storage/r2-client";
import { deleteRecordedObject } from "@/lib/recorded-lectures/storage";

export type ChapterStorageCandidates = {
  chapterId: string;
  fileAssetIds: string[];
  mainR2Keys: string[];
  recordedR2Keys: string[];
};

const FILE_OPEN_RE = /\/api\/files\/([a-zA-Z0-9_-]+)\/open/;

/**
 * Collects all storage object references owned by a chapter's lectures,
 * recorded media, and whiteboard sessions prior to soft-deletion.
 */
export async function collectChapterStorageCandidates(
  chapterId: string,
  tx: Prisma.TransactionClient
): Promise<ChapterStorageCandidates> {
  const lectures = await tx.lecture.findMany({
    where: { chapterId },
    select: {
      id: true,
      slidesUrl: true,
      recordedMedia: {
        select: { id: true, objectKey: true, thumbnailKey: true },
      },
      batchSchedules: {
        select: {
          liveWhiteboardSession: {
            select: {
              id: true,
              recordingStorageKey: true,
              pdfStorageKey: true,
              pptxStorageKey: true,
              pdfFileAssetId: true,
              pptxFileAssetId: true,
            },
          },
        },
      },
    },
  });

  const fileAssetIds = new Set<string>();
  const mainR2Keys = new Set<string>();
  const recordedR2Keys = new Set<string>();

  for (const lec of lectures) {
    if (lec.slidesUrl) {
      const m = FILE_OPEN_RE.exec(lec.slidesUrl);
      if (m?.[1]) fileAssetIds.add(m[1]);
    }
    if (lec.recordedMedia?.objectKey) recordedR2Keys.add(lec.recordedMedia.objectKey);
    if (lec.recordedMedia?.thumbnailKey) recordedR2Keys.add(lec.recordedMedia.thumbnailKey);

    for (const bs of lec.batchSchedules) {
      const wb = bs.liveWhiteboardSession;
      if (!wb) continue;
      if (wb.recordingStorageKey) mainR2Keys.add(wb.recordingStorageKey);
      if (wb.pdfStorageKey) mainR2Keys.add(wb.pdfStorageKey);
      if (wb.pptxStorageKey) mainR2Keys.add(wb.pptxStorageKey);
      if (wb.pdfFileAssetId) fileAssetIds.add(wb.pdfFileAssetId);
      if (wb.pptxFileAssetId) fileAssetIds.add(wb.pptxFileAssetId);
    }
  }

  return {
    chapterId,
    fileAssetIds: Array.from(fileAssetIds),
    mainR2Keys: Array.from(mainR2Keys),
    recordedR2Keys: Array.from(recordedR2Keys),
  };
}

/**
 * Dependency-aware external storage cleanup.
 * Verifies that NO other active Lecture, WhiteboardSession, RecordedLectureMedia,
 * or BatchFolderFile references a storage key/FileAsset before deleting it from R2.
 * Logs any failures in AuditLog for safe retry without throwing inside deletion.
 */
export async function cleanupUnreferencedChapterStorage(
  candidates: ChapterStorageCandidates,
  actorUserId: string
): Promise<{ deletedKeys: string[]; skippedSharedKeys: string[]; failedKeys: string[] }> {
  const deletedKeys: string[] = [];
  const skippedSharedKeys: string[] = [];
  const failedKeys: string[] = [];

  // 1. Resolve FileAsset IDs to main R2 keys, checking shared references
  const assetKeysToDelete: { id: string; storageKey: string }[] = [];
  if (candidates.fileAssetIds.length > 0) {
    const assets = await prisma.fileAsset.findMany({
      where: { id: { in: candidates.fileAssetIds }, status: { not: "DELETED" } },
      select: { id: true, storageKey: true },
    });

    for (const asset of assets) {
      const [otherLectureRef, otherFolderRef, otherWbRef] = await Promise.all([
        prisma.lecture.count({
          where: {
            isDeleted: false,
            slidesUrl: { contains: asset.id },
          },
        }),
        prisma.batchFolderFile.count({
          where: { fileAssetId: asset.id },
        }),
        prisma.whiteboardSession.count({
          where: {
            OR: [{ pdfFileAssetId: asset.id }, { pptxFileAssetId: asset.id }],
            batchSchedule: {
              chapter: { isDeleted: false },
            },
          },
        }),
      ]);

      if (otherLectureRef > 0 || otherFolderRef > 0 || otherWbRef > 0) {
        skippedSharedKeys.push(asset.storageKey);
      } else {
        assetKeysToDelete.push(asset);
      }
    }
  }

  // 2. Check raw main R2 keys (excluding ones already covered by FileAsset)
  const rawMainKeys = candidates.mainR2Keys.filter(
    (k) => !assetKeysToDelete.some((a) => a.storageKey === k)
  );
  for (const key of rawMainKeys) {
    const [wbRef, fileRef] = await Promise.all([
      prisma.whiteboardSession.count({
        where: {
          OR: [
            { recordingStorageKey: key },
            { pdfStorageKey: key },
            { pptxStorageKey: key },
          ],
          batchSchedule: { chapter: { isDeleted: false } },
        },
      }),
      prisma.fileAsset.count({
        where: { storageKey: key, status: { not: "DELETED" } },
      }),
    ]);

    if (wbRef > 0 || fileRef > 0) {
      skippedSharedKeys.push(key);
      continue;
    }

    try {
      await deleteR2Object(key);
      deletedKeys.push(key);
    } catch {
      failedKeys.push(key);
    }
  }

  // 3. Delete unreferenced FileAssets from R2 & mark DELETED in DB
  for (const asset of assetKeysToDelete) {
    try {
      await deleteR2Object(asset.storageKey);
      await prisma.fileAsset.update({
        where: { id: asset.id },
        data: { status: "DELETED" },
      });
      deletedKeys.push(asset.storageKey);
    } catch {
      failedKeys.push(asset.storageKey);
    }
  }

  // 4. Delete unreferenced RecordedLectureMedia R2 objects (separate RECORDED_R2 bucket)
  for (const rKey of candidates.recordedR2Keys) {
    const activeMediaRef = await prisma.recordedLectureMedia.count({
      where: {
        OR: [{ objectKey: rKey }, { thumbnailKey: rKey }],
        lecture: { isDeleted: false },
      },
    });
    if (activeMediaRef > 0) {
      skippedSharedKeys.push(rKey);
      continue;
    }

    try {
      await deleteRecordedObject(rKey);
      deletedKeys.push(rKey);
    } catch {
      failedKeys.push(rKey);
    }
  }

  if (deletedKeys.length > 0 || failedKeys.length > 0 || skippedSharedKeys.length > 0) {
    await prisma.auditLog
      .create({
        data: {
          userId: actorUserId,
          action: failedKeys.length > 0 ? "STORAGE_CLEANUP_PARTIAL" : "STORAGE_CLEANUP_COMPLETED",
          entityType: "Chapter",
          entityId: candidates.chapterId,
          metadata: {
            deletedKeys,
            skippedSharedKeys,
            failedKeys,
          },
        },
      })
      .catch(() => null);
  }

  return { deletedKeys, skippedSharedKeys, failedKeys };
}
