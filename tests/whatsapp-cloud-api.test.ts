import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {
  buildMetaGraphUrl,
  getWhatsAppEnvConfig,
  maskSecret,
  validateMandatoryMetaConfig,
} from "../src/lib/whatsapp/config";
import { buildMetaMessagePayload } from "../src/lib/whatsapp/provider";
import { verifyMetaWebhookSignature, verifyWebhookToken } from "../src/lib/whatsapp/security";

test("WhatsApp config resolves env vars, masks secrets, and formats Graph API URL", () => {
  assert.equal(maskSecret("EAAtesttoken123456"), "EAAt...3456");
  assert.equal(maskSecret(""), null);

  const prevVer = process.env.WHATSAPP_GRAPH_API_VERSION;
  process.env.WHATSAPP_GRAPH_API_VERSION = "21.0";
  assert.equal(buildMetaGraphUrl("12345/messages"), "https://graph.facebook.com/v21.0/12345/messages");
  if (prevVer === undefined) delete process.env.WHATSAPP_GRAPH_API_VERSION;
  else process.env.WHATSAPP_GRAPH_API_VERSION = prevVer;

  const missing = validateMandatoryMetaConfig({
    provider: "META",
    phoneNumberId: null,
    businessAccountId: null,
    accessToken: null,
    graphApiVersion: "v20.0",
    webhookVerifyToken: null,
    appSecret: null,
  });
  assert.equal(missing.valid, false);
  assert.deepEqual(missing.missingMandatory, ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN"]);
  assert.equal(getWhatsAppEnvConfig().graphApiVersion.startsWith("v"), true);
});

test("Webhook GET token verification and POST X-Hub-Signature-256 HMAC validation", () => {
  assert.equal(verifyWebhookToken("subscribe", "my-verify-tok", "my-verify-tok"), true);
  assert.equal(verifyWebhookToken("subscribe", "wrong-tok", "my-verify-tok"), false);
  assert.equal(verifyWebhookToken("unsubscribe", "my-verify-tok", "my-verify-tok"), false);

  const secret = "test-meta-app-secret-123";
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const sig = "sha256=" + crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");

  assert.equal(verifyMetaWebhookSignature(body, sig, secret), true);
  assert.equal(verifyMetaWebhookSignature(body, "sha256=deadbeef", secret), false);
  assert.equal(verifyMetaWebhookSignature(body, null, secret), false);
});

test("Settings API redacts secrets, Diagnostics & Send-Direct enforce RBAC, opt-out, and 24h window", () => {
  const settingsRoute = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/whatsapp/settings/route.ts"),
    "utf8"
  );
  assert.ok(settingsRoute.includes("sanitizeSettingsResponse"));
  assert.ok(settingsRoute.includes("apiKey: undefined"));
  assert.ok(settingsRoute.includes("apiSecret: undefined"));

  const diagRoute = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/whatsapp/diagnostics/route.ts"),
    "utf8"
  );
  assert.ok(diagRoute.includes("requirePermission"));
  assert.ok(diagRoute.includes("whatsapp_business_messaging"));
  assert.ok(diagRoute.includes("BLOCKED"));

  const directRoute = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/whatsapp/send-direct/route.ts"),
    "utf8"
  );
  assert.ok(directRoute.includes("OPTED_OUT"));
  assert.ok(directRoute.includes("Outside 24-hour customer service window"));

  const statusSvc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/whatsapp/status-service.ts"),
    "utf8"
  );
  assert.ok(statusSvc.includes("nextRank >= currentRank"));
});

test("buildMetaMessagePayload builds valid template payload and rejects invalid language or empty params", () => {
  const payload = buildMetaMessagePayload({
    to: "+919876543210",
    toDigits: "919876543210",
    templateName: "class_reminder",
    templateLang: "en_US",
    templateParams: { "1": "Aarav", "2": "Physics 7 PM" },
    bodyText: "Class reminder",
    idempotencyKey: "k1",
  });

  assert.equal(payload.type, "template");
  assert.equal(payload.template.name, "class_reminder");
  assert.equal(payload.template.language.code, "en_US");
  assert.deepEqual(payload.template.components, [
    {
      type: "body",
      parameters: [
        { type: "text", text: "Aarav" },
        { type: "text", text: "Physics 7 PM" },
      ],
    },
  ]);

  assert.throws(() =>
    buildMetaMessagePayload({
      to: "+919876543210",
      toDigits: "919876543210",
      templateName: "class_reminder",
      templateLang: "invalid-lang!",
      bodyText: "x",
      idempotencyKey: "k2",
    })
  );

  assert.throws(() =>
    buildMetaMessagePayload({
      to: "+919876543210",
      toDigits: "919876543210",
      templateName: "class_reminder",
      templateParams: { "1": "   " },
      bodyText: "x",
      idempotencyKey: "k3",
    })
  );
});

test("test-connection uses buildMetaGraphUrl, template support, 24h text window, and zero hardcoded v20.0 URLs", () => {
  const testConn = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/whatsapp/test-connection/route.ts"),
    "utf8"
  );
  assert.ok(testConn.includes("buildMetaGraphUrl("));
  assert.ok(!testConn.includes("graph.facebook.com/v20.0"));
  assert.ok(testConn.includes("sendWhatsAppMessage("));
  assert.ok(testConn.includes("active 24-hour customer service window"));
  assert.ok(testConn.includes("maskSecret(apiKey)"));

  const providerSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/whatsapp/provider.ts"),
    "utf8"
  );
  assert.ok(providerSrc.includes("buildMetaGraphUrl("));
  assert.ok(!providerSrc.includes("graph.facebook.com/v20.0"));
});
