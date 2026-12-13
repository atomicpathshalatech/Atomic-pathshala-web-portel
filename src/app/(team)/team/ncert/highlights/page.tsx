import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";

export const metadata: Metadata = {
  title: "NCERT Smart Highlights | Atomic Pathshala",
  description: "Generate and review two-colour NCERT Smart Reader highlights",
};

export default async function NcertHighlightsIndexPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    redirect("/login");
  }

  const [canReview, canGenerate] = await Promise.all([
    hasPermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW),
    hasPermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE),
  ]);
  if (!canReview && !canGenerate) {
    redirect("/team");
  }

  const documents = await prisma.ncertDocument.findMany({
    orderBy: { createdAt: "desc" },
    take: 60,
    include: {
      academicSubject: { select: { name: true } },
      academicChapter: { select: { title: true, chapterNumber: true } },
      academicClass: { select: { name: true } },
    },
  });

  const pendingCounts = await prisma.ncertHighlight.groupBy({
    by: ["documentId"],
    where: { reviewStatus: "PENDING" },
    _count: { _all: true },
  });
  const pendingMap = new Map(pendingCounts.map((c) => [c.documentId, c._count._all]));

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-lg font-bold text-slate-900">NCERT Smart Highlights</h1>
        <p className="text-xs text-slate-500">
          Generate two-colour exam highlights (PYQ-asked &amp; NEET-2027 predicted) and review them
          before students see them.
        </p>
      </div>

      {documents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
          No NCERT documents found yet. Upload NCERT chapters from the NCERT Content Ops page first.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {documents.map((doc) => {
            const pending = pendingMap.get(doc.id) ?? 0;
            return (
              <Link
                key={doc.id}
                href={`/team/ncert/highlights/${doc.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {doc.academicSubject.name} · Ch {doc.academicChapter.chapterNumber}:{" "}
                    {doc.academicChapter.title}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {doc.academicClass.name} · {doc.language === "HINDI" ? "हिंदी" : "English"} ·{" "}
                    {doc.totalPages} pages
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {pending > 0 && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      {pending} to review
                    </span>
                  )}
                  <span className="material-symbols-outlined text-base text-slate-400">
                    chevron_right
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
