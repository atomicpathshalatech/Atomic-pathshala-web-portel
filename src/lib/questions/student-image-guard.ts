/**
 * Student-facing image security & role boundary.
 *
 * Ensures SOURCE_REFERENCE images (full PDF question cards / source screenshots)
 * are strictly excluded from all student APIs, student test runners, reviews,
 * and solutions. Only explicitly cropped content images (statement, option,
 * solution, or FIGURE/DIAGRAM assets) are permitted for student clients.
 */

export type ImageRole =
  | "SOURCE_REFERENCE"
  | "QUESTION_STATEMENT"
  | "QUESTION_OPTION"
  | "QUESTION_SOLUTION";

export interface QuestionAssetLike {
  type?: string | null;
  publicUrl?: string | null;
}

export function isSourceReferenceUrl(
  url?: string | null,
  referenceImageUrl?: string | null,
  assets?: QuestionAssetLike[] | null
): boolean {
  if (!url || !url.trim()) return false;
  const trimmed = url.trim();
  if (referenceImageUrl && trimmed === referenceImageUrl.trim()) return true;
  if (assets?.some((a) => a.type === "REFERENCE" && a.publicUrl?.trim() === trimmed)) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  return (
    lower.includes("/questions/q_") ||
    lower.includes("/ref_") ||
    lower.includes("reference") ||
    lower.includes("question-ref") ||
    // Full question-card crops (never student-facing; only -stmt.png / -opt-*.png are)
    /\/chem-q\d+\.png(?:$|\?)/.test(lower)
  );
}

/**
 * Resolves the only student-safe statement diagram URL for a question,
 * returning null if the URL is a source reference or if the statement
 * already embeds its own cropped markdown image(s).
 */
export function resolveStudentQuestionImageUrl(q: {
  imageUrl?: string | null;
  referenceImageUrl?: string | null;
  assets?: QuestionAssetLike[] | null;
  statement?: string | null;
}): string | null {
  const statementHasImage = Boolean(q.statement && /!\[[^\]]*\]\([^)]+\)/.test(q.statement));
  if (statementHasImage) return null;

  const diagramAsset = q.assets?.find(
    (a) =>
      (a.type === "FIGURE" || a.type === "DIAGRAM" || a.type === "STATEMENT") &&
      a.publicUrl &&
      !isSourceReferenceUrl(a.publicUrl, q.referenceImageUrl, q.assets)
  );
  if (diagramAsset?.publicUrl) return diagramAsset.publicUrl;

  if (q.imageUrl && !isSourceReferenceUrl(q.imageUrl, q.referenceImageUrl, q.assets)) {
    return q.imageUrl;
  }
  return null;
}

/**
 * Strips all admin-only source reference fields from a serialized question DTO
 * before sending it to a student client.
 */
export function sanitizeQuestionForStudent<T extends Record<string, any>>(
  q: T
): Omit<T, "referenceImageUrl"> & { imageUrl: string | null } {
  const safeImageUrl = resolveStudentQuestionImageUrl({
    imageUrl: q.imageUrl,
    referenceImageUrl: q.referenceImageUrl,
    assets: q.assets,
    statement: q.statement,
  });
  const copy: Record<string, any> = { ...q, imageUrl: safeImageUrl };
  delete copy.referenceImageUrl;
  if (Array.isArray(copy.assets)) {
    copy.assets = copy.assets.filter((a: any) => a?.type !== "REFERENCE");
  }
  return copy as Omit<T, "referenceImageUrl"> & { imageUrl: string | null };
}
