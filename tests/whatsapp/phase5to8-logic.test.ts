/**
 * Phases 5–8 offline logic proofs (no database).
 *
 * Proves the rules the spec's "before you say it is done" cares about, using the
 * exact pure modules the app ships (imported by the runtime files):
 *   - click tracking: unguessable tokens, no PII in the link, bot/preview filter
 *   - CRM scoring: payment → HOT, priority never moves backwards, score deltas
 *   - audience: opted-out always excluded, no-opt-in cannot receive promotions
 *   - cost: base + 18% GST math is honest
 *   - SMS: "Not set up" with a reason when DLT is not configured
 *   - delivery: a healthy in-flight row can be claimed once (no double send)
 *
 * A full live walk-through (import → campaign → send → click → CRM, with
 * screenshots) additionally needs a test database and is done separately.
 *
 *   node --import tsx --test tests/whatsapp/phase5to8-logic.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";

import { generateTrackingToken, trackedLink, isBotUserAgent } from "../../src/lib/whatsapp/click-core";
import {
  isPaymentDestination,
  nextPriorityForClick,
  raisePriority,
  clickScoreDelta,
} from "../../src/lib/crm/click-scoring";
import { hasPermission, classifyRecipient } from "../../src/lib/whatsapp/audience-core";
import { computeCost } from "../../src/lib/whatsapp/cost-core";
import { computeSmsStatus } from "../../src/lib/whatsapp/sms-core";
import { tryClaim, isRowClaimable, LEASE_MS, type QueueRowState } from "../../src/lib/whatsapp/claim-core";

// ---- Phase 5: click tracking ------------------------------------------------

test("tracking token is unguessable, unique and URL-safe", () => {
  const a = generateTrackingToken();
  const b = generateTrackingToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 20, "token should be long");
  assert.match(a, /^[A-Za-z0-9_-]+$/, "token must be URL-safe (base64url)");
});

test("tracked link carries no phone/name — only the token", () => {
  const url = trackedLink("https://ap.atomicpathshala.in", "TOKEN123");
  assert.equal(url, "https://ap.atomicpathshala.in/r/TOKEN123");
  assert.ok(!/\d{10}/.test(url), "no 10-digit phone in the link");
});

test("bots, previews and scanners are detected; a real phone browser is not", () => {
  for (const ua of [
    "WhatsApp/2.23",
    "facebookexternalhit/1.1",
    "Mozilla/5.0 (compatible; Googlebot/2.1)",
    "curl/8.1",
    "Slackbot-LinkExpanding 1.0",
    "", // no UA at all
  ]) {
    assert.equal(isBotUserAgent(ua), true, `should flag bot: "${ua}"`);
  }
  const realPhone =
    "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36";
  assert.equal(isBotUserAgent(realPhone), false, "a real mobile browser is not a bot");
});

// ---- Phase 6: CRM scoring ---------------------------------------------------

test("payment/checkout destination is detected", () => {
  assert.equal(isPaymentDestination("https://ap.atomicpathshala.in/checkout?c=1"), true);
  assert.equal(isPaymentDestination("https://ap.atomicpathshala.in/pay/123"), true);
  assert.equal(isPaymentDestination("https://razorpay.com/x"), true);
  assert.equal(isPaymentDestination("https://ap.atomicpathshala.in/neet-test-series"), false);
});

test("priority only moves up, never backwards", () => {
  // normal click: COLD warms, WARM/HOT unchanged
  assert.equal(nextPriorityForClick("COLD", false), "WARM");
  assert.equal(nextPriorityForClick("WARM", false), "WARM");
  assert.equal(nextPriorityForClick("HOT", false), "HOT");
  // payment click: everyone becomes HOT
  assert.equal(nextPriorityForClick("COLD", true), "HOT");
  assert.equal(nextPriorityForClick("HOT", true), "HOT");
  // raisePriority never downgrades
  assert.equal(raisePriority("HOT", "COLD"), "HOT");
  assert.equal(raisePriority("WARM", "HOT"), "HOT");
});

test("score delta: 10 for a click, 20 for a payment-page click", () => {
  assert.equal(clickScoreDelta(false), 10);
  assert.equal(clickScoreDelta(true), 20);
});

// ---- Phase 3/7: audience & permission --------------------------------------

test("permission = consent record OR linked student", () => {
  assert.equal(hasPermission({ consentSource: "REGISTRATION" }), true);
  assert.equal(hasPermission({ studentId: "stu_1" }), true);
  assert.equal(hasPermission({ consentSource: null, studentId: null }), false);
  assert.equal(hasPermission({}), false);
});

test("opted-out is ALWAYS excluded; no-opt-in cannot receive promotions", () => {
  // opted-out, even WITH permission, is excluded
  assert.equal(classifyRecipient({ status: "OPTED_OUT", permission: true }), "optedOut");
  assert.equal(classifyRecipient({ status: "INVALID", permission: true }), "invalid");
  // active but no permission → not sendable
  assert.equal(classifyRecipient({ status: "ACTIVE", permission: false }), "noPermission");
  // only active + permission is actually sent
  assert.equal(classifyRecipient({ status: "ACTIVE", permission: true }), "valid");
});

// ---- Phase 2: cost + GST ----------------------------------------------------

test("cost is base + GST, honest math (no hidden price)", () => {
  // 100 messages @ 80 paise, 18% GST → 8000 + 1440 = 9440 paise = ₹94.40
  const c = computeCost(100, 80, 18);
  assert.equal(c.basePaise, 8000);
  assert.equal(c.gstPaise, 1440);
  assert.equal(c.totalPaise, 9440);
  assert.equal(c.totalRupees, 94.4);
  // zero / negative counts never go below zero
  assert.equal(computeCost(-5, 80, 18).totalPaise, 0);
});

// ---- Phase 7: SMS DLT honesty ----------------------------------------------

test("promotional SMS reports Not set up with a reason when DLT is missing", () => {
  const off = computeSmsStatus({});
  assert.equal(off.configured, false);
  assert.ok(off.reason && /DLT/.test(off.reason), "reason should mention DLT");

  assert.deepEqual(computeSmsStatus({ msg91Key: "k", flowTemplateId: "t" }), {
    configured: true,
    provider: "MSG91_FLOW",
    reason: null,
  });
  assert.equal(
    computeSmsStatus({ twilioSid: "s", twilioToken: "t", twilioFrom: "+1" }).provider,
    "TWILIO"
  );
});

// ---- Phase 4: no double send -----------------------------------------------

function row(over: Partial<QueueRowState> = {}): QueueRowState {
  return { status: "PENDING", scheduledFor: 0, leaseUntil: null, attempts: 0, maxAttempts: 3, ...over };
}

test("a healthy in-flight message is claimed once — never twice", () => {
  const now = 1_000_000;
  const r = row();
  assert.equal(tryClaim(r, now), true, "first worker claims it");
  assert.equal(r.status, "PROCESSING");
  // a second overlapping worker sees a live lease and cannot re-claim it
  assert.equal(tryClaim(r, now + 1000), false, "second worker is blocked");
});

test("a crashed worker's row is reclaimable only after the lease expires", () => {
  const now = 2_000_000;
  const r = row({ status: "PROCESSING", leaseUntil: now + 10_000, attempts: 1 });
  assert.equal(isRowClaimable(r, now), false, "live lease — not reclaimable");
  assert.equal(isRowClaimable(r, now + LEASE_MS + 1), true, "expired lease — reclaimable");
});

test("a row that hit max attempts, or is scheduled for later, is not claimable", () => {
  const now = 3_000_000;
  assert.equal(isRowClaimable(row({ attempts: 3, maxAttempts: 3 }), now), false);
  assert.equal(isRowClaimable(row({ scheduledFor: now + 60_000 }), now), false, "future schedule");
});
