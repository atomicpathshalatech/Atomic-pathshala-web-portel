import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import HighlightsReviewClient from "./HighlightsReviewClient";

export const metadata: Metadata = {
  title: "NCERT Smart Reader Highlights | Atomic Pathshala",
  description: "Generate and review AI-authored PYQ / prediction highlights before students see them",
};

export default async function NcertHighlightsReviewPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    redirect("/login");
  }

  const canGenerate = await hasPermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE);
  const canReview = await hasPermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

  if (!canGenerate && !canReview) {
    redirect("/team");
  }

  return <HighlightsReviewClient canGenerate={canGenerate} canReview={canReview} />;
}
