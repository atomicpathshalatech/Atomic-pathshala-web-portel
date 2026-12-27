import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { verifyWidgetOtp } from "@/lib/msg91-otp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * In-app OTP verify. MSG91 checks the entered code against the reqId from
 * /widget-send and, on success, returns an access token (JWT) proving the
 * number was verified. We return that token; the caller then exchanges it:
 *   - login:    signIn("otp", { identifier, smsToken: accessToken })
 *   - register: POST /api/auth/otp/verify-widget { phone, accessToken }
 * Both re-confirm the token with MSG91 and bind it to the number, so a client
 * cannot forge a login by sending a token for a different number.
 */
const schema = z.object({
  reqId: z.string().trim().min(6),
  otp: z.string().trim().regex(/^\d{4,8}$/, "Enter the code from the SMS."),
});

export async function POST(request: NextRequest) {
  try {
    const { reqId, otp } = schema.parse(await request.json());

    const result = await verifyWidgetOtp(reqId, otp);
    if (!result.ok) {
      const msg = result.error.toLowerCase();
      if (msg.includes("exceed") || msg.includes("retry")) {
        return apiError("Too many wrong attempts. Please request a new code.", 429, { code: "OTP_ATTEMPTS" });
      }
      return apiError("That code is not correct or has expired. Please try again.", 400, { code: "OTP_WRONG" });
    }

    return apiSuccess({ verified: true, accessToken: result.accessToken });
  } catch (error) {
    return handleApiError(error);
  }
}
