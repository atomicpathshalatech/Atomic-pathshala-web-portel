import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getChapterDetail } from "@/lib/selection-bank/selection-bank-service";
import { SelectionBankChapterView } from "@/components/selection-bank/SelectionBankChapterView";

export const metadata: Metadata = {
  title: "Chapter | Atomic Selection Bank",
  description: "Manage NCERT topics, curated questions, verification, and topic-wise PDF export",
};

export default async function AtomicSelectionBankChapterPage({
  params,
}: {
  params: { chapterId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const canRead = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
  if (!canRead) redirect("/team");

  const [canCreate, canUpdate, canDelete, canVerify, canImport, chapter] = await Promise.all([
    hasPermission(session.user.id, PERMISSIONS.QUESTION_CREATE),
    hasPermission(session.user.id, PERMISSIONS.QUESTION_UPDATE),
    hasPermission(session.user.id, PERMISSIONS.QUESTION_DELETE),
    hasPermission(session.user.id, PERMISSIONS.QUESTION_VERIFY),
    hasPermission(session.user.id, PERMISSIONS.QUESTION_IMPORT),
    getChapterDetail(params.chapterId),
  ]);

  if (!chapter) notFound();

  return (
    <SelectionBankChapterView
      initialChapter={chapter as any}
      permissions={{ canCreate, canUpdate, canDelete, canVerify, canImport }}
    />
  );
}
