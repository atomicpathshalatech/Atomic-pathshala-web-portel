import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { sendWidgetOtp } from "@/lib/msg91-otp";
import { PHONE_RE, OTP_TTL_MINUTES, normalisePhone, hashIp, checkSendRateLimit } from "@/lib/otp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * In-app OTP send (no popup, no captcha token, no template id). MSG91's widget
 * API generates and texts the code; we just ask it to, then hand the client a
 * reqId to pair with the verify step. Existing-account detection decides
 * login vs. registration up front, exactly like the legacy /otp/send route.
 */
const schema = z.object({
  phone: z.string().trim().min(10),
  // "auth" = unified flow: send the OTP regardless of whether the number is
  // already registered; the caller decides login vs. sign-up after verify.
  mode: z.enum(["login", "register", "auth"]).default("register"),
});

export async function POST(request: NextRequest) {
  try {
    const { phone: rawPhone, mode } = schema.parse(await request.json());
    const phone = normalisePhone(rawPhone);
    if (!PHONE_RE.test(phone)) return apiError("Enter a valid 10-digit Indian mobile number.", 422);

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;
    const ipHash = hashIp(ip);

    const existingUser = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (mode === "register" && existingUser) {
      return apiSuccess({
        existingAccount: true,
        message: "An account already exists for this number. Please sign in instead.",
      });
    }
    if (mode === "login" && !existingUser) {
      return apiSuccess({
        noAccount: true,
        message: "No account found for this number. Please create an account.",
      });
    }

    const rl = await checkSendRateLimit(phone, ipHash);
    if (rl) return apiError(rl.message, 429, { code: "RATE_LIMITED", details: { retryAfter: rl.retryAfter } });

    const sent = await sendWidgetOtp(`91${phone}`);
    if (!sent.ok) {
      await prisma.auditLog.create({
        data: {
          action: "OTP_SENT",
          entityType: "OTP",
          entityId: phone,
          metadata: { mode, delivered: false, reason: sent.error },
        },
      }).catch(() => undefined);
      return apiError("We could not send the code right now. Please try again in a moment.", 502, {
        code: "OTP_DELIVERY_FAILED",
      });
    }

    // A throwaway row so resend-cooldown and per-number / per-IP rate limits
    // work. MSG91 owns the real code and its verification; nothing here is
    // ever compared against the entered OTP.
    await prisma.otpChallenge.create({
      data: {
        phone,
        purpose: "STUDENT_SIGNUP",
        codeHash: `widget:${sent.reqId}`,
        ipHash,
        expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
      },
    }).catch(() => undefined);

    await prisma.auditLog.create({
      data: {
        action: "OTP_SENT",
        entityType: "OTP",
        entityId: phone,
        metadata: { mode, delivered: true, via: "msg91-widget-api" },
      },
    }).catch(() => undefined);

    return apiSuccess({ sent: true, reqId: sent.reqId });
  } catch (error) {
    return handleApiError(error);
  }
}
