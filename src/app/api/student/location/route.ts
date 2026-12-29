import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Opt-in precise (GPS) location.
 *
 *  GET  → the signed-in user's consent state + last-known fix.
 *  PUT  → turn consent on/off ({ consent: boolean }). Turning it off clears the
 *         stored fix immediately and records revokedAt.
 *  POST → store a fix ({ latitude, longitude, accuracy?, source? }). The fix is
 *         ONLY kept while consent is true — a POST with consent off is ignored.
 *
 * Nothing here is captured without the student first enabling consent in the
 * app AND the browser granting the geolocation permission (both gates live on
 * the client); this endpoint is the server half that persists the decision.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const row = await prisma.userLocationConsent.findUnique({ where: { userId: session.user.id } });
  return NextResponse.json({
    consent: row?.consent ?? false,
    consentAt: row?.consentAt?.toISOString() ?? null,
    lastLatitude: row?.consent ? row?.lastLatitude ?? null : null,
    lastLongitude: row?.consent ? row?.lastLongitude ?? null : null,
    lastAccuracyM: row?.consent ? row?.lastAccuracyM ?? null : null,
    lastCapturedAt: row?.consent ? row?.lastCapturedAt?.toISOString() ?? null : null,
  });
}

export async function PUT(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const consent = Boolean(body?.consent);
  const now = new Date();

  const row = await prisma.userLocationConsent.upsert({
    where: { userId: session.user.id },
    create: {
      userId: session.user.id,
      consent,
      consentAt: consent ? now : null,
      revokedAt: consent ? null : now,
    },
    update: consent
      ? { consent: true, consentAt: now, revokedAt: null }
      : {
          // Revoke: stop tracking and wipe the stored fix at once.
          consent: false,
          revokedAt: now,
          lastLatitude: null,
          lastLongitude: null,
          lastAccuracyM: null,
          lastCapturedAt: null,
          lastSource: null,
        },
  });

  return NextResponse.json({ consent: row.consent });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  const accuracy = body?.accuracy != null ? Number(body.accuracy) : null;
  const source = typeof body?.source === "string" ? body.source.slice(0, 40) : "APP";

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return NextResponse.json({ error: "Invalid coordinates" }, { status: 400 });
  }

  // Only keep a fix while consent is active — never trust a stray POST.
  const existing = await prisma.userLocationConsent.findUnique({
    where: { userId: session.user.id },
    select: { consent: true },
  });
  if (!existing?.consent) {
    return NextResponse.json({ ok: false, reason: "no-consent" }, { status: 409 });
  }

  await prisma.userLocationConsent.update({
    where: { userId: session.user.id },
    data: {
      lastLatitude: latitude,
      lastLongitude: longitude,
      lastAccuracyM: accuracy != null && Number.isFinite(accuracy) ? accuracy : null,
      lastCapturedAt: new Date(),
      lastSource: source,
    },
  });

  return NextResponse.json({ ok: true });
}
