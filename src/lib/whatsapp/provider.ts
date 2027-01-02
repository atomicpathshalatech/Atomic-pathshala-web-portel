import { WhatsAppSendParams, WhatsAppSendResult, WhatsAppProviderType } from "./types";
import { getWhatsAppSettings } from "./settings";
import { buildMetaGraphUrl, maskSecret } from "./config";
import { evaluateSend } from "@/lib/messaging/send-gate";

const TEMPLATE_LANG_RE = /^[a-z]{2,3}(?:_[A-Z]{2})?$/;

export function buildMetaMessagePayload(
  params: WhatsAppSendParams & { toDigits: string }
): Record<string, any> {
  const payload: Record<string, any> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: params.toDigits,
  };

  if (params.templateName) {
    const langCode = (params.templateLang || process.env.WHATSAPP_TEMPLATE_LANG || "en").trim();
    if (!TEMPLATE_LANG_RE.test(langCode)) {
      throw new Error(`Invalid WhatsApp template language code: "${langCode}". Expected format like "en" or "en_US".`);
    }

    const components: any[] = [];
    // HEADER — a document, or (point 8 fix) an image / video by link.
    if (params.document) {
      components.push({
        type: "header",
        parameters: [
          {
            type: "document",
            document: { link: params.document.url, filename: params.document.filename },
          },
        ],
      });
    } else if (params.mediaUrl) {
      const fmt = (params.headerFormat || "IMAGE").toLowerCase(); // image | video | document
      const mediaParam: Record<string, any> = { type: fmt };
      mediaParam[fmt] = { link: params.mediaUrl };
      components.push({ type: "header", parameters: [mediaParam] });
    }

    if (params.templateParams) {
      const entries = Object.entries(params.templateParams);
      if (entries.length > 0) {
        const bodyParams = entries.map(([key, val]) => {
          if (val === null || val === undefined || String(val).trim() === "") {
            throw new Error(`Template parameter "${key}" cannot be empty.`);
          }
          return { type: "text", text: String(val).trim() };
        });
        components.push({ type: "body", parameters: bodyParams });
      }
    }

    // BUTTON — fill the dynamic suffix on a URL button (Phase 5 click tracking).
    if (params.buttonUrlSuffix) {
      components.push({
        type: "button",
        sub_type: "url",
        index: String(params.buttonIndex ?? 0),
        parameters: [{ type: "text", text: params.buttonUrlSuffix }],
      });
    }

    payload.type = "template";
    payload.template = {
      name: params.templateName.trim(),
      language: { code: langCode },
      ...(components.length > 0 ? { components } : {}),
    };
  } else if (params.document) {
    payload.type = "document";
    payload.document = {
      link: params.document.url,
      filename: params.document.filename,
      caption: params.bodyText,
    };
  } else if (params.mediaUrl) {
    payload.type = "image";
    payload.image = {
      link: params.mediaUrl,
      caption: params.bodyText,
    };
  } else {
    payload.type = "text";
    payload.text = {
      preview_url: false,
      body: params.bodyText,
    };
  }

  return payload;
}

/**
 * Clean Indian phone number into E.164 standard +91XXXXXXXXXX
 */
export function sanitizeIndianPhoneNumber(phone: string): { isValid: boolean; cleanPhone: string; formattedE164: string } {
  if (!phone) return { isValid: false, cleanPhone: "", formattedE164: "" };

  // Remove spaces, dashes, parentheses
  let digits = phone.replace(/[^\d+]/g, "").trim();

  // If starts with +91, remove +91 prefix for normalization
  if (digits.startsWith("+91")) {
    digits = digits.slice(3);
  } else if (digits.startsWith("91") && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0") && digits.length === 11) {
    digits = digits.slice(1);
  }

  // Pure 10-digit check
  const digitsOnly = digits.replace(/\D/g, "");
  if (digitsOnly.length === 10 && /^[6-9]\d{9}$/.test(digitsOnly)) {
    return {
      isValid: true,
      cleanPhone: digitsOnly,
      formattedE164: `+91${digitsOnly}`,
    };
  }

  return {
    isValid: false,
    cleanPhone: digitsOnly,
    formattedE164: phone,
  };
}

export async function sendWhatsAppMessage(params: WhatsAppSendParams): Promise<WhatsAppSendResult> {
  const settings = await getWhatsAppSettings();
  const provider = settings.provider || "INTERAKT";

  // HUMAN-SEND GATE: nothing leaves this function — not even a MOCK dispatch —
  // unless a staff member pressed Send (fail-closed on unreadable settings).
  const gate = await evaluateSend(params.sendAuthorization);
  if (!gate.allowed) {
    console.warn(`[WHATSAPP_SEND_BLOCKED] ${gate.reason}`);
    return {
      success: false,
      status: "SKIPPED",
      skipped: true,
      provider,
      error: gate.message || gate.reason,
    };
  }

  const { isValid, formattedE164 } = sanitizeIndianPhoneNumber(params.to);
  if (!isValid && !params.to.startsWith("+")) {
    return {
      success: false,
      status: "FAILED",
      provider,
      error: `Invalid phone number format: ${params.to}. Expected valid 10-digit Indian mobile number.`,
    };
  }

  const destinationNumber = isValid ? formattedE164 : params.to;

  // 1. MOCK / DEV PROVIDER
  if (provider === "MOCK") {
    console.log(`[WHATSAPP_MOCK_DISPATCH] To: ${destinationNumber}`);
    console.log(`[WHATSAPP_MOCK_DISPATCH] Body:\n${params.bodyText}`);
    return {
      success: true,
      messageId: `mock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      status: "SENT",
      provider: "MOCK",
      rawResponse: { mock: true, timestamp: new Date().toISOString() },
    };
  }

  // Check if credentials are configured for live provider
  if (!settings.apiKey && !process.env.WHATSAPP_ACCESS_TOKEN && !process.env.WHATSAPP_API_KEY) {
    console.warn(`[WHATSAPP_KEY_NOT_CONFIGURED] Provider ${provider} has no API key or access token set. Go to /team/whatsapp Settings to configure.`);
    return {
      success: false,
      messageId: `not_configured_${Date.now()}`,
      status: "FAILED",
      provider,
      error: "WhatsApp credentials are not configured. Go to WhatsApp Automation Settings to enter your credentials.",
    };
  }

  // 2. INTERAKT API PROVIDER
  if (provider === "INTERAKT") {
    try {
      // Clean phone number without leading '+'
      const interaktPhoneNumber = destinationNumber.replace(/^\+/, "");
      const countryCode = "+91";
      const rawPhone = interaktPhoneNumber.startsWith("91") ? interaktPhoneNumber.slice(2) : interaktPhoneNumber;

      const endpoint = "https://api.interakt.ai/v1/public/message/";
      const payload: any = {
        countryCode: countryCode,
        phoneNumber: rawPhone,
        type: params.templateName ? "Template" : "Text",
      };

      if (params.templateName) {
        const headerUrl = params.document?.url ?? params.mediaUrl;
        payload.template = {
          name: params.templateName,
          languageCode: process.env.WHATSAPP_TEMPLATE_LANG || "en",
          headerValues: headerUrl ? [headerUrl] : undefined,
          ...(params.document ? { fileName: params.document.filename } : {}),
          bodyValues: params.templateParams ? Object.values(params.templateParams).map(String) : [],
        };
      } else if (params.document) {
        payload.type = "Document";
        payload.data = { message: params.bodyText, mediaUrl: params.document.url, fileName: params.document.filename };
      } else {
        payload.data = {
          message: params.bodyText,
        };
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${settings.apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      const resJson = await response.json().catch(() => ({}));
      if (!response.ok || resJson.result === false) {
        return {
          success: false,
          status: "FAILED",
          provider: "INTERAKT",
          error: resJson.message || `Interakt returned HTTP ${response.status}`,
          rawResponse: resJson,
        };
      }

      return {
        success: true,
        messageId: resJson.id || resJson.messageId || `interakt_${Date.now()}`,
        status: "SENT",
        provider: "INTERAKT",
        rawResponse: resJson,
      };
    } catch (err: any) {
      return {
        success: false,
        status: "FAILED",
        provider: "INTERAKT",
        error: err.message || "Interakt network exception",
      };
    }
  }

  // 3. META CLOUD API DIRECT PROVIDER
  if (provider === "META") {
    try {
      const phoneNumberId = settings.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID;
      let accessToken = settings.apiKey || process.env.WHATSAPP_ACCESS_TOKEN;

      // Handle case where numeric App ID was entered in apiKey field
      if (accessToken && /^\d+$/.test(accessToken)) {
        console.warn(`[WHATSAPP_META_NUMERIC_KEY] settings.apiKey (${maskSecret(accessToken)}) appears to be a numeric ID rather than a Meta Access Token. Falling back to env.`);
        accessToken = process.env.WHATSAPP_ACCESS_TOKEN || undefined;
      }

      if (!phoneNumberId || !accessToken) {
        return {
          success: false,
          status: "FAILED",
          provider: "META",
          error: "Missing Meta Phone Number ID or Access Token. Configure Permanent System User Token in /team/whatsapp Settings.",
        };
      }

      const metaTo = destinationNumber.replace(/\D/g, "");
      const endpoint = buildMetaGraphUrl(`${phoneNumberId}/messages`);
      const payload = buildMetaMessagePayload({ ...params, toDigits: metaTo });

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });

      const resJson = await response.json().catch(() => ({}));
      if (!response.ok || resJson.error) {
        let errMsg = resJson.error?.message || `Meta Cloud API error (HTTP ${response.status})`;
        if (resJson.error?.code === 190 && resJson.error?.error_subcode === 463) {
          errMsg = "Meta WhatsApp Access Token has expired. Please update with a Permanent System User Token in /team/whatsapp.";
        } else if (resJson.error?.code === 190) {
          errMsg = "Invalid Meta WhatsApp Access Token. A valid token starts with 'EAA...' and must be generated from Meta Business Suite.";
        } else if (resJson.error?.code === 131030) {
          errMsg = "Recipient number is not in Meta's allowed list (#131030). When using Meta's test phone number (+1 555...), recipients must be verified in Meta's test list, or a real Indian business number must be linked in Meta WhatsApp API Setup.";
        } else if (resJson.error?.code === 131047) {
          errMsg = "Meta 24-hour customer window expired. A pre-approved WhatsApp Template is required to message this recipient.";
        } else if (resJson.error?.code === 132000 || resJson.error?.code === 132001) {
          errMsg = `WhatsApp template error (#${resJson.error.code}): Verify template name, approval status, and parameter count.`;
        } else if (response.status === 429 || resJson.error?.code === 130429 || resJson.error?.code === 80007) {
          errMsg = "Meta WhatsApp rate limit reached (429). Message will be retried with backoff.";
        }
        return {
          success: false,
          status: "FAILED",
          provider: "META",
          error: errMsg,
          rawResponse: resJson,
        };
      }

      const messageId = resJson.messages?.[0]?.id || `meta_${Date.now()}`;
      return {
        success: true,
        messageId,
        status: "SENT",
        provider: "META",
        rawResponse: resJson,
      };
    } catch (err: any) {
      return {
        success: false,
        status: "FAILED",
        provider: "META",
        error: err.message || "Meta Cloud API network exception",
      };
    }
  }

  // 4. Providers without a real integration (AISENSY / GUPSHUP / unknown).
  // Never report these as SENT: nothing was actually delivered.
  console.warn(`[WHATSAPP_PROVIDER_NOT_IMPLEMENTED] Provider ${provider} has no dispatch integration.`);
  return {
    success: false,
    status: "FAILED",
    provider,
    error: `WhatsApp provider ${provider} is not implemented. Use META or INTERAKT.`,
  };
}
