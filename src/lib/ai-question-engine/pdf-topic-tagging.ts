/**
 * Finding F-02 — deterministic per-chunk topic tagging.
 *
 * Tags each extracted PDF chunk with the detected syllabus topic it most
 * closely belongs to, so topic-aware retrieval at generation time can match
 * the teacher-selected topic against a real per-chunk label instead of a raw
 * word-overlap scan of the whole file (which forced a whole-file fallback and
 * produced off-topic questions).
 *
 * Deterministic (no extra AI call): each detected topic is profiled by the
 * words in its name + subtopics + concept summary, and each chunk is assigned
 * the best-matching topic above a small overlap threshold (else null).
 *
 * Kept free of heavy imports (no prisma/storage) so it is unit-testable.
 */

export interface DetectedTopicProfileInput {
  topic: string;
  subtopics?: string[];
  conceptSummary?: string;
}

export interface TaggableChunk {
  id: string;
  content: string;
  heading?: string | null;
}

/** Minimum fraction of a topic's profile words that must appear in a chunk. */
export const CHUNK_TOPIC_MATCH_THRESHOLD = 0.2;
/**
 * Minimum number of DISTINCT profile words that must appear — guards against a
 * single incidental word (e.g. "chemical" in "chemical energy") tagging an
 * unrelated chunk to the wrong topic.
 */
export const CHUNK_TOPIC_MIN_HITS = 2;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");

export function assignChunkTopics(
  chunks: TaggableChunk[],
  detectedTopics: DetectedTopicProfileInput[]
): Array<{ id: string; detectedTopic: string | null }> {
  const profiles = detectedTopics
    .map((t) => ({
      topic: (t.topic || "").trim(),
      words: new Set(
        [t.topic || "", ...(t.subtopics || []), t.conceptSummary || ""]
          .flatMap((x) => norm(String(x)).split(" "))
          .filter((w) => w.length > 3)
      ),
    }))
    .filter((p) => p.topic && p.words.size > 0);

  return chunks.map((c) => {
    if (!profiles.length) return { id: c.id, detectedTopic: null };
    const hay = new Set(
      norm(`${c.heading ?? ""} ${c.content}`)
        .split(" ")
        .filter((w) => w.length > 3)
    );
    let best: { topic: string; score: number; hits: number } | null = null;
    for (const p of profiles) {
      let hits = 0;
      for (const w of p.words) if (hay.has(w)) hits++;
      const score = p.words.size ? hits / p.words.size : 0;
      if (score > (best?.score ?? 0)) best = { topic: p.topic, score, hits };
    }
    const matched = Boolean(best && best.score >= CHUNK_TOPIC_MATCH_THRESHOLD && best.hits >= CHUNK_TOPIC_MIN_HITS);
    return { id: c.id, detectedTopic: matched ? best!.topic : null };
  });
}
