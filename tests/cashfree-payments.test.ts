// Run: node --conditions=react-server --import tsx --test tests/cashfree-payments.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { addWorkingDays, failureReason, paymentMethodName, refundWorkingDays } from "../src/lib/commerce/payment-messages";
import { cashfreeMode, normalizeIndianPhone, verifyCashfreeSignature } from "../src/lib/payments/cashfree";

test("webhook signature covers the timestamp and the raw body", () => {
  process.env.CASHFREE_SECRET_KEY = "secret";
  const body = '{"payment_amount": 170.00}';
  const sig = crypto.createHmac("sha256", "secret").update("1746427759733" + body).digest("base64");
  assert.equal(verifyCashfreeSignature(body, sig, "1746427759733"), true);
  assert.equal(verifyCashfreeSignature(body.replace("170.00", "170"), sig, "1746427759733"), false);
  assert.equal(verifyCashfreeSignature(body, sig, "1746427759734"), false);
  assert.equal(verifyCashfreeSignature(body, sig, null), false);
});

test("real money only when production is set explicitly", () => {
  for (const v of ["", "prod", "sandbox"]) {
    process.env.CASHFREE_ENV = v;
    assert.equal(cashfreeMode(), "sandbox");
  }
  process.env.CASHFREE_ENV = "production";
  assert.equal(cashfreeMode(), "production");
  process.env.CASHFREE_ENV = "";
});

test("phone numbers", () => {
  for (const ok of ["9876543210", "+91 98765 43210", "09876543210"]) assert.equal(normalizeIndianPhone(ok), "9876543210");
  for (const bad of ["", null, "12345", "1234567890"]) assert.equal(normalizeIndianPhone(bad), null);
});

test("failure reasons in plain words", () => {
  assert.match(failureReason({ payment_status: "FAILED", error_details: { error_reason: "insufficient_funds" } }), /balance/);
  assert.match(failureReason({ payment_status: "FAILED", error_details: { error_code: "TRANSACTION_DECLINED", error_reason: "incorrect_pin" } }), /PIN/);
  assert.match(failureReason({ payment_status: "USER_DROPPED" }), /cancelled/);
  assert.equal(failureReason({ payment_status: "FAILED" }), "The bank did not approve this payment.");
});

test("method names and refund dates skip weekends", () => {
  assert.equal(paymentMethodName({ payment_group: "credit_card" }), "CARD");
  assert.equal(paymentMethodName({ payment_method: { upi: {} } }), "UPI");
  assert.equal(addWorkingDays(new Date("2027-01-01T06:00:00Z"), 5).toISOString().slice(0, 10), "2027-01-08");
  assert.deepEqual([refundWorkingDays("UPI"), refundWorkingDays("CARD"), refundWorkingDays(null)], [5, 7, 10]);
});
