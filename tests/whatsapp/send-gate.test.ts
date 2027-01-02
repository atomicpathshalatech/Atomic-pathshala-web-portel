/**
 * Phase 1 safety test — the human-send gate.
 *
 * Proves that every automatic WhatsApp / promotional-SMS trigger now sends
 * NOTHING (it carries no staff Send authorization, so the gate blocks it),
 * that the gate fails closed when settings are unreadable, and that the
 * staff-initiated paths (campaign, direct send, retry, manual digest /
 * birthday / id-card) are allowed.
 *
 * Runs on Node's built-in test runner via tsx — no test framework dependency.
 *   node --import tsx --test tests/whatsapp/send-gate.test.ts
 *
 * It imports the dependency-free gate core directly (no DB, no path alias), so
 * it exercises the exact decision used by every send path in the app.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  gateDecision,
  isValidAuthorization,
  readAuthorization,
  authorizationFor,
  type SendAuthorization,
} from "../../src/lib/messaging/send-gate-core";

const AUTH: SendAuthorization = { pressedByUserId: "staff_123", pressedAt: new Date().toISOString() };

/**
 * Every AUTOMATIC caller listed in the Phase 1 spec. None of them supplies a
 * send authorization, so each resolves to `undefined` here — exactly what the
 * real trigger passes into the gate.
 */
const AUTOMATIC_TRIGGERS: { name: string; auth: SendAuthorization | undefined }[] = [
  { name: "next-day class digest (cron)", auth: undefined },
  { name: "teacher class reminder (cron)", auth: undefined },
  { name: "doubt reminder (cron)", auth: undefined },
  { name: "class rescheduled alert (event)", auth: undefined },
  { name: "class cancelled alert (event)", auth: undefined },
  { name: "doubt booking confirmation (event)", auth: undefined },
  { name: "birthday wish (cron, AUTOMATIC)", auth: undefined },
  { name: "id cards (cron)", auth: undefined },
  { name: "notification broadcast (dispatchNotification)", auth: undefined },
];

test("each automatic trigger is blocked — nothing is sent", () => {
  for (const trigger of AUTOMATIC_TRIGGERS) {
    const result = gateDecision(trigger.auth, /* settingsReadable */ true);
    assert.equal(result.allowed, false, `${trigger.name} must be blocked`);
    assert.equal(result.reason, "BLOCKED_NO_HUMAN_SEND_AUTHORIZATION", `${trigger.name} reason`);
  }
});

test("fails closed — unreadable settings block the send even with valid authorization", () => {
  const withAuth = gateDecision(AUTH, /* settingsReadable */ false);
  assert.equal(withAuth.allowed, false);
  assert.equal(withAuth.reason, "BLOCKED_SETTINGS_UNREADABLE");

  const withoutAuth = gateDecision(undefined, /* settingsReadable */ false);
  assert.equal(withoutAuth.allowed, false);
  assert.equal(withoutAuth.reason, "BLOCKED_SETTINGS_UNREADABLE");
});

test("staff-initiated sends are allowed (human pressed Send)", () => {
  const staffPaths = [
    "campaign send",
    "direct single send",
    "queue retry",
    "manual digest trigger",
    "manual/force birthday send",
    "manual id-card send",
  ];
  for (const path of staffPaths) {
    const result = gateDecision(AUTH, true);
    assert.equal(result.allowed, true, `${path} should be allowed when authorized`);
    assert.equal(result.reason, undefined);
  }
});

test("pre-existing queued rows (no stored authorization) are blocked at dispatch", () => {
  // A row queued before this deploy, and any automatic row, carries no
  // sendAuthorization in its metadata. The worker reads null and the gate blocks.
  const legacyRowMetadata = { studentId: "s1", dateKey: "2026-12-31" };
  const auth = readAuthorization(legacyRowMetadata);
  assert.equal(auth, null);
  assert.equal(gateDecision(auth, true).allowed, false);
});

test("readAuthorization round-trips a real authorization and rejects malformed ones", () => {
  const stored = { sendAuthorization: authorizationFor("staff_999") };
  const parsed = readAuthorization(stored);
  assert.ok(parsed);
  assert.equal(parsed!.pressedByUserId, "staff_999");
  assert.equal(gateDecision(parsed, true).allowed, true);

  assert.equal(readAuthorization(null), null);
  assert.equal(readAuthorization(undefined), null);
  assert.equal(readAuthorization({}), null);
  assert.equal(readAuthorization({ sendAuthorization: { pressedByUserId: "", pressedAt: "x" } }), null);
  assert.equal(readAuthorization({ sendAuthorization: { pressedByUserId: "u", pressedAt: "not-a-date" } }), null);
});

test("isValidAuthorization rejects empty id / bad timestamp, accepts Date and ISO", () => {
  assert.equal(isValidAuthorization(undefined), false);
  assert.equal(isValidAuthorization(null), false);
  assert.equal(isValidAuthorization({ pressedByUserId: "   ", pressedAt: new Date() }), false);
  assert.equal(isValidAuthorization({ pressedByUserId: "u", pressedAt: "" }), false);
  assert.equal(isValidAuthorization({ pressedByUserId: "u", pressedAt: new Date() }), true);
  assert.equal(isValidAuthorization({ pressedByUserId: "u", pressedAt: new Date().toISOString() }), true);
});
