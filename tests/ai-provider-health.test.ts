import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  classifyProviderFailure,
  maskApiKey,
  parseProviderKeyList,
  parseRetryAfterMs,
  providerKeyHealth,
} from "../src/lib/ai/provider-health";
import { isDeadKeyError } from "../src/lib/ai/gemini-models";

test("1-9: Error classification distinguishes rate limits, insufficient_quota, 402 billing, 401/403, 404, 503, and timeout", () => {
  // Genuine insufficient_quota (OpenAI 429) -> QUOTA_EXHAUSTED (not temporary rate limit)
  const oaiQuota = classifyProviderFailure({
    provider: "OPENAI",
    httpStatus: 429,
    error: "You exceeded your current quota, please check your plan and billing details. (insufficient_quota)",
  });
  assert.equal(oaiQuota.status, "QUOTA_EXHAUSTED");
  assert.equal(oaiQuota.retryable, false);

  // Temporary 429 rate limit with Retry-After -> RATE_LIMITED (recoverable, NOT dead key!)
  const groqRl = classifyProviderFailure({
    provider: "GROQ",
    httpStatus: 429,
    error: "Rate limit reached for model llama-3.1-8b-instant",
    headers: { "retry-after": "15" },
  });
  assert.equal(groqRl.status, "RATE_LIMITED");
  assert.equal(groqRl.retryable, true);
  assert.equal(groqRl.cooldownMs, 15_000);

  // Gemini 429 regional RPM quota -> RATE_LIMITED, NOT 6h dead-key
  const gem429 = new Error(
    '[429 Too Many Requests] Quota exceeded for quota metric "API requests" and limit "Request limit per minute for a region" quota_limit_value:"0"'
  );
  assert.equal(isDeadKeyError(gem429), false);
  const gemRl = classifyProviderFailure({ provider: "GEMINI", httpStatus: 429, error: gem429 });
  assert.equal(gemRl.status, "RATE_LIMITED");

  // Gemini 402 prepayment credits depleted -> BILLING_RESTRICTED & dead key
  const gem402 = new Error("[402 Payment Required] Your prepayment credits are depleted.");
  assert.equal(isDeadKeyError(gem402), true);
  const gemBilling = classifyProviderFailure({ provider: "GEMINI", httpStatus: 402, error: gem402 });
  assert.equal(gemBilling.status, "BILLING_RESTRICTED");

  // 401 Auth failed
  const authErr = classifyProviderFailure({ provider: "OPENAI", httpStatus: 401, error: "Incorrect API key provided" });
  assert.equal(authErr.status, "AUTH_FAILED");

  // 403 Permission denied
  const permErr = classifyProviderFailure({ provider: "GEMINI", httpStatus: 403, error: "PERMISSION_DENIED" });
  assert.equal(permErr.status, "PERMISSION_DENIED");

  // 404 Model unavailable -> NOT keyScoped
  const modelErr = classifyProviderFailure({ provider: "GEMINI", httpStatus: 404, error: "model not found" });
  assert.equal(modelErr.status, "MODEL_UNAVAILABLE");
  assert.equal(modelErr.keyScoped, false);

  // 503 Provider outage -> NOT keyScoped
  const outageErr = classifyProviderFailure({ provider: "GEMINI", httpStatus: 503, error: "503 high demand overloaded" });
  assert.equal(outageErr.status, "PROVIDER_OUTAGE");
  assert.equal(outageErr.keyScoped, false);

  // Network timeout -> NOT keyScoped
  const netErr = classifyProviderFailure({ provider: "GROQ", error: "ETIMEDOUT fetch failed" });
  assert.equal(netErr.status, "NETWORK_ERROR");
  assert.equal(netErr.keyScoped, false);
});

test("10-18: ProviderKeyHealthManager isolates keys/providers, rotates healthy keys, and auto-recovers after cooldown", () => {
  providerKeyHealth.resetForTests();

  const k1 = "sk-test-key-0001";
  const k2 = "sk-test-key-0002";
  const g1 = "AIzaSyTestKey0001";

  // k1 hits temporary rate limit, k2 and Gemini g1 remain healthy
  providerKeyHealth.recordFailure("OPENAI", k1, {
    status: "RATE_LIMITED",
    httpStatus: 429,
    retryable: true,
    keyScoped: true,
    cooldownMs: 60_000,
    message: "RPM limit",
  });
  providerKeyHealth.recordSuccess("OPENAI", k2, { model: "gpt-4o-mini", latencyMs: 120 });
  providerKeyHealth.recordSuccess("GEMINI", g1, { model: "gemini-3-flash-preview", latencyMs: 95 });

  // Only k2 is selected when k1 is cooling down
  const eligibleOai = providerKeyHealth.selectEligibleKeys("OPENAI", [k1, k2], false);
  assert.deepEqual(eligibleOai, [k2]);
  const eligibleGem = providerKeyHealth.selectEligibleKeys("GEMINI", [g1], false);
  assert.deepEqual(eligibleGem, [g1]);

  // Simulate expired cooldown -> k1 auto-recovers to HEALTHY without DB/manual edits
  const snap = providerKeyHealth.getSnapshot();
  const k1Rec = snap.find((r) => r.fingerprint === maskApiKey(k1));
  assert.ok(k1Rec);
  // Record a 1ms cooldown and wait 5ms
  providerKeyHealth.recordFailure("OPENAI", k1, {
    status: "RATE_LIMITED",
    httpStatus: 429,
    retryable: true,
    keyScoped: true,
    cooldownMs: 1,
    message: "short",
  });
  const start = Date.now();
  while (Date.now() - start < 5) {}
  const recovered = providerKeyHealth.selectEligibleKeys("OPENAI", [k1, k2], false);
  assert.deepEqual(recovered, [k1, k2]);
});

test("19-20: Key masking, multi-key parsing, Retry-After parsing, and Admin Health endpoint wiring", () => {
  assert.equal(maskApiKey("sk-proj-abcdefgh1234"), "sk-pro...1234");
  assert.deepEqual(parseProviderKeyList(' "keyA12345678" , keyB12345678, keyA12345678 '), [
    "keyA12345678",
    "keyB12345678",
  ]);
  assert.equal(parseRetryAfterMs({ "retry-after": "12" }), 12_000);
  assert.equal(parseRetryAfterMs(null, "Please retry in 8.5s"), 8_500);

  const apiSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/ai-health/route.ts"),
    "utf8"
  );
  assert.ok(apiSrc.includes("requirePermission"));
  assert.ok(apiSrc.includes("maskApiKey"));
  assert.ok(apiSrc.includes("probeSingleKey"));
});
