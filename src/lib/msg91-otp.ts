import "server-only";

/**
 * Server-side MSG91 OTP Widget API.
 *
 * The same widget that already delivers OTP SMS to students, driven from our
 * own server instead of the client-side popup. This lets us render the OTP
 * entry INSIDE the app (no external popup/dialog) while MSG91 still generates,
 * sends and verifies the code — so there is no template id to manage and no
 * captcha token needed (the widget's captcha is turned off in the panel).
 *
 *   sendOtp   -> reqId (ties this request to the number)
 *   verifyOtp -> access token (JWT), which the rest of the app confirms with
 *                MSG91 via verifyAccessToken (see lib/auth/login-otp.ts and
 *                /api/auth/otp/verify-widget) and binds to the number.
 *
 * The authkey is server-only and never reaches the browser.
 */

const SEND_URL = "https://api.msg91.com/api/v5/widget/sendOtp";
const VERIFY_URL = "https://api.msg91.com/api/v5/widget/verifyOtp";
const RETRY_URL = "https://api.msg91.com/api/v5/widget/retryOtp";

function creds(): { widgetId: string; authkey: string } | null {
  const widgetId = process.env.NEXT_PUBLIC_MSG91_WIDGET_ID?.trim();
  const authkey = process.env.MSG91_WIDGET_AUTHKEY?.trim();
  if (!widgetId || !authkey) return null;
  return { widgetId, authkey };
}

export function widgetConfigured(): boolean {
  return creds() !== null;
}

type MsgResp = { type?: string; message?: string; code?: number };

async function call(url: string, authkey: string, body: Record<string, unknown>): Promise<MsgResp> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", authkey },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return (await res.json().catch(() => ({}))) as MsgResp;
}

/** Send an OTP to a number in international format (e.g. "917668543654"). */
export async function sendWidgetOtp(
  identifier: string
): Promise<{ ok: true; reqId: string } | { ok: false; error: string }> {
  const c = creds();
  if (!c) return { ok: false, error: "OTP service is not configured." };
  try {
    const r = await call(SEND_URL, c.authkey, { widgetId: c.widgetId, identifier });
    if ((r.type ?? "").toLowerCase() === "success" && r.message) {
      return { ok: true, reqId: String(r.message) };
    }
    return { ok: false, error: r.message || "Could not send the code right now." };
  } catch {
    return { ok: false, error: "Could not reach the OTP service." };
  }
}

/** Resend using the same request id (same or configured retry channel). */
export async function retryWidgetOtp(
  reqId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const c = creds();
  if (!c) return { ok: false, error: "OTP service is not configured." };
  try {
    const r = await call(RETRY_URL, c.authkey, { widgetId: c.widgetId, reqId });
    if ((r.type ?? "").toLowerCase() === "success") return { ok: true };
    return { ok: false, error: r.message || "Could not resend the code." };
  } catch {
    return { ok: false, error: "Could not reach the OTP service." };
  }
}

/**
 * Verify the code for a request id. On success returns the MSG91 access token
 * (a JWT) that proves the number was verified; callers confirm it server-side
 * with verifyAccessToken before trusting it.
 */
export async function verifyWidgetOtp(
  reqId: string,
  otp: string
): Promise<{ ok: true; accessToken: string } | { ok: false; error: string; code?: number }> {
  const c = creds();
  if (!c) return { ok: false, error: "OTP service is not configured." };
  try {
    const r = await call(VERIFY_URL, c.authkey, { widgetId: c.widgetId, reqId, otp });
    if ((r.type ?? "").toLowerCase() === "success" && r.message) {
      return { ok: true, accessToken: String(r.message) };
    }
    return { ok: false, error: r.message || "That code is not correct.", code: r.code };
  } catch {
    return { ok: false, error: "Could not reach the OTP service." };
  }
}
