import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { SocialMediaStudioShell } from "@/components/social-studio/SocialMediaStudioShell";

export const metadata: Metadata = {
  title: "Social Media Studio & Analytics Center | Atomic OPS",
};

export default async function SocialMediaStudioPage() {
  try {
    const ctx = await requireSocialStudioContext();
    return (
      <SocialMediaStudioShell
        permissions={{
          roleName: ctx.roleName,
          canDesign: ctx.canDesign,
          canApprove: ctx.canApprove,
          canManageSettings: ctx.canManageSettings,
        }}
      />
    );
  } catch {
    redirect("/team");
  }
}
