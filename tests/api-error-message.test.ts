import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorMessage } from "@/lib/api/client-error";

// Problem 4: the server sends `error` as a STRING; the UI must read the real
// reason, not the old `error.message` (always undefined for a string).
test("reads the string error body the server actually sends", () => {
  assert.equal(apiErrorMessage({ success: false, error: "per-minute quota used up (429)" }), "per-minute quota used up (429)");
  assert.equal(
    apiErrorMessage({ success: false, error: "You already have 3 generation batches running. Please wait for one to finish before starting another." }),
    "You already have 3 generation batches running. Please wait for one to finish before starting another."
  );
});

test("still reads an object-shaped error.message if present", () => {
  assert.equal(apiErrorMessage({ error: { message: "key blocked" } }), "key blocked");
});

test("falls back to errorDetails / message / reason", () => {
  assert.equal(apiErrorMessage({ errorDetails: "Gemini timed out after 25s" }), "Gemini timed out after 25s");
  assert.equal(apiErrorMessage({ reason: "too many batches" }), "too many batches");
});

test("empty / malformed bodies return empty string (so the caller's fallback shows)", () => {
  assert.equal(apiErrorMessage(null), "");
  assert.equal(apiErrorMessage({}), "");
  assert.equal(apiErrorMessage({ error: "" }), "");
  assert.equal(apiErrorMessage("oops"), "");
});
