/**
 * Per-question dwell timing.
 *
 * The old runner reported 1–2 seconds per question (and a near-zero overall
 * time) because nothing ever wrote AttemptAnswer.timeTakenSec for a real
 * Test — the column kept its default of 0, and the analysis engine sums those
 * zeros. This measures the time a student actually spends on each question and
 * persists it to that existing column.
 *
 * Time is measured as wall-clock deltas (Date.now) between question changes,
 * NOT a ticking counter:
 *   - A single `now() - enteredAt` delta is correct even when the browser tab
 *     was backgrounded — throttled setInterval/requestAnimationFrame ticks
 *     would silently undercount, which is exactly the "tab in background
 *     doesn't count" symptom.
 *   - There is only ever one source of truth per question, so the old
 *     double-`setInterval` (start twice / clear once) drift is impossible.
 *
 * The tracker reports the ACCUMULATED total for a question every time, and the
 * server stores that absolute value — so a resent save or a submit that
 * repeats a question's time is idempotent, never additive.
 */

/** Hard ceiling per question so a left-open tab (or a clock jump) can't record
 * an absurd dwell. 6h comfortably exceeds any real single-question time. */
export const MAX_QUESTION_DWELL_SEC = 6 * 60 * 60;

/** Normalise a raw dwell measurement to a non-negative whole number of seconds
 * within the allowed range. Non-finite / negative (e.g. a backwards clock) → 0. */
export function clampDwellSec(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(MAX_QUESTION_DWELL_SEC, Math.round(seconds));
}

/** Overall test time is defined as the sum of the per-question dwell times —
 * never a separate, independently-drifting wall-clock counter. */
export function totalDwellSec(perQuestion: Record<string, number>): number {
  let total = 0;
  for (const v of Object.values(perQuestion)) total += clampDwellSec(v);
  return total;
}

/**
 * Accumulates how long each question is on screen. One instance lives for the
 * duration of an attempt; `enter(qid)` is called whenever the visible question
 * changes (first paint, navigation, resume-after-refresh), and `secondsFor` /
 * `snapshot` read the running totals to send to the server.
 */
export class DwellTracker {
  private acc: Record<string, number> = {};
  private currentQid: string | null = null;
  private enteredAt = 0;

  // `now` is injectable so the behaviour is deterministically testable.
  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Switch the on-screen question. Commits the time spent on the previous one
   * first, so navigating A→B credits A with its full dwell. Re-entering the
   * question already current is a no-op (no lost or double-counted time). */
  enter(qid: string): void {
    if (qid === this.currentQid) return;
    this.commit();
    this.currentQid = qid;
    this.enteredAt = this.now();
  }

  private liveDeltaSec(): number {
    if (this.currentQid == null) return 0;
    return Math.max(0, (this.now() - this.enteredAt) / 1000);
  }

  /** Fold the time spent on the current question into its total and restart its
   * clock from now. Call before reading a final snapshot (e.g. on submit). */
  commit(): void {
    if (this.currentQid == null) return;
    this.acc[this.currentQid] = (this.acc[this.currentQid] ?? 0) + this.liveDeltaSec();
    this.enteredAt = this.now();
  }

  /** Accumulated seconds for a question, including the time it has been on
   * screen so far if it is the current one. Always clamped. */
  secondsFor(qid: string): number {
    const live = qid === this.currentQid ? this.liveDeltaSec() : 0;
    return clampDwellSec((this.acc[qid] ?? 0) + live);
  }

  /** Clamped per-question totals for every question seen so far. */
  snapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    const ids = new Set(Object.keys(this.acc));
    if (this.currentQid) ids.add(this.currentQid);
    for (const id of ids) out[id] = this.secondsFor(id);
    return out;
  }
}
