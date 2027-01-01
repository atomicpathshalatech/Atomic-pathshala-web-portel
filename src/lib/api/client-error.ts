/**
 * Reads the human error message from an API JSON body (Problem 4).
 *
 * The server's apiError() puts the message in `error` as a plain STRING, but the
 * UI used to read `error.message` — which is always undefined for a string — so
 * the real reason ("quota over", "key blocked", "too many batches", "timed out")
 * was lost and the teacher only ever saw a generic fallback. This reads whichever
 * shape is present, then any `details`, without exposing secrets.
 */
export function apiErrorMessage(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const body = json as Record<string, unknown>;
  const err = body.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object") {
    const msg = (err as Record<string, unknown>).message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  }
  // Some failures carry the reason in a separate field.
  for (const key of ["errorDetails", "message", "reason"]) {
    const v = body[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}
