import type { NextAuthOptions } from "next-auth";
import { AUTH_SECRET } from "@/lib/auth-secret";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import {
  checkDeviceLoginAllowed,
  createDeviceSession,
  extractRequestMeta,
  isDeviceSessionValid,
  type RequestDeviceMeta,
  type DeviceCategory,
} from "@/lib/security/device-session";
import { normaliseLoginIdentifier } from "@/lib/validation/auth";
import { checkLoginEmailCode, consumeLoginEmailCode } from "@/lib/auth/login-otp";
import { checkVerifyToken, consumeVerifyTokenById } from "@/lib/otp";

const CAN_SIGN_IN: string[] = ["ACTIVE", "PENDING_VERIFICATION", "APPROVAL_PENDING", "INVITED", "NO_ROLE"];

// Sliding-window brute-force guard for password login (per identifier + IP)
const PASSWORD_FAIL_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_MAX_FAILS = 8;
const passwordFailTracker = new Map<string, number[]>();

function isPasswordRateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (passwordFailTracker.get(key) ?? []).filter((t) => now - t < PASSWORD_FAIL_WINDOW_MS);
  if (recent.length === 0) passwordFailTracker.delete(key);
  else passwordFailTracker.set(key, recent);
  return recent.length >= PASSWORD_MAX_FAILS;
}

function recordPasswordFailure(key: string): void {
  const now = Date.now();
  const recent = (passwordFailTracker.get(key) ?? []).filter((t) => now - t < PASSWORD_FAIL_WINDOW_MS);
  recent.push(now);
  passwordFailTracker.set(key, recent);
}

function clearPasswordFailures(key: string): void {
  passwordFailTracker.delete(key);
}

const DEVICE_FIELDS = {
  deviceId: { label: "Device ID", type: "text" },
  deviceName: { label: "Device Name", type: "text" },
  deviceCategory: { label: "Device Category", type: "text" },
  replaceSessionId: { label: "Replace Session ID", type: "text" },
} as const;

async function findSignInUser(identifier: string) {
  const id = normaliseLoginIdentifier(identifier);
  return prisma.user.findFirst({
    where: id.kind === "phone" ? { phone: id.value } : { email: id.value },
    include: { role: true },
  });
}

/**
 * The part of every sign-in after the person is proven (password or OTP):
 * device limits / replacement and the device session. One place, so OTP
 * login can never skip a rule that password login enforces.
 */
async function completeSignIn(
  user: NonNullable<Awaited<ReturnType<typeof findSignInUser>>>,
  credentials: Record<string, string | undefined>,
  req: { headers?: unknown } | undefined
) {
  const now = new Date();
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now, lastActiveAt: now } });

  const headerMeta = extractRequestMeta(req?.headers as Record<string, string | string[] | undefined>);
  const meta: RequestDeviceMeta = {
    ...headerMeta,
    deviceId: credentials.deviceId || headerMeta.deviceId || undefined,
    deviceName: credentials.deviceName || headerMeta.deviceName || undefined,
    deviceCategory: (credentials.deviceCategory as DeviceCategory) || headerMeta.deviceCategory || undefined,
  };
  const replaceSessionId = credentials.replaceSessionId || undefined;

  // Verify device allowance and category limits — replaceSessionId can only
  // resolve a category/total limit conflict, never bypass DEVICE_BLOCKED or CATEGORY_NOT_ALLOWED.
  const check = await checkDeviceLoginAllowed(user.id, meta);
  if (!check.allowed) {
    const canReplace =
      Boolean(replaceSessionId) &&
      (check.reason === "CATEGORY_LIMIT_REACHED" || check.reason === "TOTAL_LIMIT_REACHED");
    if (!canReplace) {
      const payload = JSON.stringify({ code: check.reason, message: check.message, conflictingSession: check.conflictingSession });
      throw new Error(`DEVICE_RESTRICTION:${payload}`);
    }
  }

  const deviceSessionId = await createDeviceSession(user.id, meta, replaceSessionId);
  try {
    const { recordSuccessfulLogin } = await import("@/lib/analytics/session-tracking");
    await recordSuccessfulLogin({
      userId: user.id,
      role: user.role?.name ?? null,
      deviceSessionId,
      meta,
    });
  } catch (err) {
    console.error("[record_successful_login_error]", err);
  }
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role?.name ?? null,
    image: user.photoUrl ?? undefined,
    deviceSessionId,
  };
}

/**
 * Enterprise Authentication & Session Policy:
 * - 30-day persistent rolling sessions (maxAge: 30 days, updateAge: 24h).
 * - Multi-device category policy: default allows 1 Laptop, 1 Tablet, 1 Mobile.
 * - Persistent device recognition: client passes deviceId + deviceCategory + deviceName.
 * - Device replacement workflow for users switching phones/computers.
 * - Admin per-user controls for allowed device categories and max limits.
 */
export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60, // 30 days persistent session
    updateAge: 24 * 60 * 60,   // update token once every 24 hours
  },
  cookies: {
    sessionToken: {
      name: process.env.NODE_ENV === "production" ? "__Secure-next-auth.session-token" : "next-auth.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
        maxAge: 30 * 24 * 60 * 60, // 30 days cookie
      },
    },
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        ...DEVICE_FIELDS,
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null;
        const meta = extractRequestMeta(req?.headers as Record<string, string | string[] | undefined>);
        const normId = normaliseLoginIdentifier(credentials.email);
        const rlKey = `${normId.value}::${meta.ip}`;
        if (isPasswordRateLimited(rlKey)) {
          throw new Error("ACCOUNT_LOCKED:Too many failed login attempts. Please wait 15 minutes or sign in with OTP.");
        }

        const user = await findSignInUser(credentials.email);
        if (!user) {
          recordPasswordFailure(rlKey);
          const { recordFailedLogin } = await import("@/lib/analytics/session-tracking");
          await recordFailedLogin({
            identifier: credentials.email,
            reason: "USER_NOT_FOUND_OR_INACTIVE",
            meta,
          });
          return null;
        }
        const isValid = await bcrypt.compare(credentials.password, user.passwordHash);
        if (!isValid) {
          recordPasswordFailure(rlKey);
          const { recordFailedLogin } = await import("@/lib/analytics/session-tracking");
          await recordFailedLogin({
            userId: user.id,
            identifier: credentials.email,
            reason: "INVALID_PASSWORD",
            meta,
          });
          return null;
        }
        if (!CAN_SIGN_IN.includes(user.status)) {
          throw new Error("ACCOUNT_SUSPENDED:Your account is currently suspended or inactive. Please contact support.");
        }
        clearPasswordFailures(rlKey);
        return completeSignIn(user, credentials, req);
      },
    }),
    // Log in by OTP: a `verifyToken` proving the account's own mobile number
    // was just OTP-verified by us (POST /api/auth/otp/verify), or an email
    // login code (lib/auth/login-otp). The SMS code is generated, texted and
    // checked entirely server-side — there is no captcha / human-verification
    // step anywhere in this path.
    CredentialsProvider({
      id: "otp",
      name: "OTP",
      credentials: {
        identifier: { label: "Mobile number or email", type: "text" },
        code: { label: "Code", type: "text" },
        verifyToken: { label: "Verify token", type: "text" },
        ...DEVICE_FIELDS,
      },
      async authorize(credentials, req) {
        if (!credentials?.identifier) return null;
        const user = await findSignInUser(credentials.identifier);
        if (!user) return null;
        if (!CAN_SIGN_IN.includes(user.status)) {
          throw new Error("ACCOUNT_SUSPENDED:Your account is currently suspended or inactive. Please contact support.");
        }
        // Validate the SMS verify token without spending it yet: a device-limit
        // prompt may retry this same sign-in, and the token must survive until
        // the login truly completes. It is consumed only on success, below.
        const smsVerify =
          credentials.verifyToken && user.phone
            ? await checkVerifyToken(user.phone, "STUDENT_SIGNUP", credentials.verifyToken)
            : null;
        const bySms = Boolean(smsVerify?.ok);
        const emailChallenge = !bySms && credentials.code ? await checkLoginEmailCode(user.id, credentials.code) : null;
        if (!bySms && !emailChallenge) return null;
        const signedIn = await completeSignIn(user, credentials, req);
        if (smsVerify?.ok) await consumeVerifyTokenById(smsVerify.id);
        if (emailChallenge) await consumeLoginEmailCode(emailChallenge);
        return signedIn;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role: string | null }).role ?? null;
        token.deviceSessionId = (user as { deviceSessionId?: string | null }).deviceSessionId ?? null;
        token.deviceValid = true;
        token.deviceCheckedAt = Date.now();
        return token;
      }

      // Check device validity every 60s
      const DEVICE_CHECK_TTL_MS = 60_000;
      const checkedAt = typeof token.deviceCheckedAt === "number" ? token.deviceCheckedAt : 0;
      if (Date.now() - checkedAt > DEVICE_CHECK_TTL_MS) {
        try {
          token.deviceValid = await isDeviceSessionValid(token.deviceSessionId ?? undefined);
        } catch (err) {
          console.error("[auth] isDeviceSessionValid check failed:", err);
          // Preserve existing validity state rather than forcing revoked sessions back to true
          token.deviceValid = token.deviceValid ?? false;
        }
        token.deviceCheckedAt = Date.now();
      }
      return token;
    },
    async session({ session, token }) {
      const valid = token.deviceValid !== false;
      if (session.user && valid && token.id) {
        session.user.id = token.id as string;
        session.user.role = (token.role as string | null) ?? null;
      } else if (session.user && !valid) {
        delete (session as any).user;
      }
      return session;
    },
  },
  secret: AUTH_SECRET,
};
