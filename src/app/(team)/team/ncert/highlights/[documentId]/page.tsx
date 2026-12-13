import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import HighlightReviewClient from "@/components/ncert/HighlightReviewClient";

export const metadata: Metadata = {
  title: "NCERT Highlight Review | Atomic Pathshala",
};

export default async function NcertHighlightReviewPage({
  params,
}: {
  params: { documentId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    redirect("/login");
  }

  const [canReview, canGenerate] = await Promise.all([
    hasPermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW),
    hasPermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE),
  ]);

  // Reviewing is the primary action here; generating alone also grants access
  // (so a generator can watch progress), but the queue needs one of the two.
  if (!canReview && !canGenerate) {
    redirect("/team");
  }

  return (
    <HighlightReviewClient
      documentId={params.documentId}
      canGenerate={canGenerate}
      canReview={canReview}
    />
  );
}
