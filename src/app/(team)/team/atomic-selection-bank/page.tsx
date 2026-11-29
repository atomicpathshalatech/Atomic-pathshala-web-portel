import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { listSubjectsWithStats } from "@/lib/selection-bank/selection-bank-service";
import { SelectionBankWorkspace } from "@/components/selection-bank/SelectionBankWorkspace";

export const metadata: Metadata = {
  title: "Atomic Selection Bank | Atomic Pathshala",
  description: "Curated, verified, important questions organized subject-wise, chapter-wise, and topic-wise",
};

export default async function AtomicSelectionBankPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const canRead = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
  if (!canRead) redirect("/team");

  const [canCreate, canUpdate, canDelete, subjects] = await Promise.all([
    hasPermission(session.user.id, PERMISSIONS.QUESTION_CREATE),
    hasPermission(session.user.id, PERMISSIONS.QUESTION_UPDATE),
    hasPermission(session.user.id, PERMISSIONS.QUESTION_DELETE),
    listSubjectsWithStats(),
  ]);

  return (
    <SelectionBankWorkspace
      initialSubjects={subjects}
      permissions={{ canCreate, canUpdate, canDelete }}
    />
  );
}
