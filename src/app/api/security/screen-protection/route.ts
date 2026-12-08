import { NextResponse } from "next/server";
import { getServerScreenProtectionPolicy } from "@/lib/security/screen-protection-server";

export const dynamic = "force-dynamic";

export async function GET() {
  const policy = await getServerScreenProtectionPolicy();

  return NextResponse.json(
    {
      success: true,
      data: {
        policy,
        fetchedAt: new Date().toISOString(),
      },
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        Pragma: "no-cache",
        Expires: "0",
      },
    }
  );
}
