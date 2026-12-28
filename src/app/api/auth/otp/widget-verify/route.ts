import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { verifyWidgetOtp } from "@/lib/msg91-otp";
import { prisma } from "@/lib/db";
import { normalisePhone, PHONE_RE } from "@/lib/otp";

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
  // Unified flow: pass the number so we can tell the caller whether it is an
  // existing student (→ log in) or new (→ show the inline sign-up form).
  // This is a plain DB lookup; it does NOT consume the MSG91 access token, so
  // the token stays valid for the single verifyAccessToken the next step runs.
  phone: z.string().trim().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const { reqId, otp, phone } = schema.parse(await request.json());

    const result = await verifyWidgetOtp(reqId, otp);
    if (!result.ok) {
      const msg = result.error.toLowerCase();
      if (msg.includes("exceed") || msg.includes("retry")) {
        return apiError("Too many wrong attempts. Please request a new code.", 429, { code: "OTP_ATTEMPTS" });
      }
      return apiError("That code is not correct or has expired. Please try again.", 400, { code: "OTP_WRONG" });
    }

    let existingAccount: boolean | undefined;
    if (phone) {
      const p = normalisePhone(phone);
      if (PHONE_RE.test(p)) {
        const user = await prisma.user.findUnique({ where: { phone: p }, select: { id: true } });
        existingAccount = Boolean(user);
      }
    }

    return apiSuccess({
      verified: true,
      accessToken: result.accessToken,
      ...(existingAccount !== undefined ? { existingAccount } : {}),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
