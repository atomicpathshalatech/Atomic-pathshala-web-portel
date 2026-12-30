import type { Metadata } from "next";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { ModuleStudioList, type ModuleRow } from "@/components/team-portal/ModuleStudioList";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Module Studio" };

export default async function ModuleStudioListPage() {
  const session = await getServerSession(authOptions);
  const canDelete = session?.user?.id ? await hasPermission(session.user.id, PERMISSIONS.MODULE_DELETE) : false;
  const modules = await prisma.module.findMany({
    include: { brandProfile: { select: { name: true } }, _count: { select: { pages: true, exportHistory: true } } },
    orderBy: { createdAt: "desc" },
  });

  const rows: ModuleRow[] = modules.map((m) => ({
    id: m.id,
    title: m.title,
    code: m.code,
    status: m.status,
    brandName: m.brandProfile?.name ?? null,
    pages: m._count.pages,
    exports: m._count.exportHistory,
    createdAt: m.createdAt.toISOString(),
  }));

  return (
    <div className="space-y-stack-lg max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface">Module Studio</h1>
          <p className="font-body-md text-body-md text-on-surface-variant">
            Upload a source PDF, extract and structure its content, apply a brand, export.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/team/modules/redesign"
            className="bg-gradient-to-r from-teal-600 to-emerald-600 text-white rounded-full px-5 py-2.5 font-label-md text-label-md font-bold flex items-center gap-1.5 shadow-md hover:shadow-lg transition-all"
          >
            <span className="material-symbols-outlined text-lg">auto_fix_high</span>
            Module Redesign Studio
          </Link>
          <Link
            href="/team/brand-profiles"
            className="text-label-md text-label-md text-primary hover:underline flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-lg">palette</span>
            Brand Profiles
          </Link>
          <Link
            href="/team/modules/new"
            className="bg-surface-container-high text-on-surface rounded-full px-4 py-2.5 font-label-md text-label-md flex items-center gap-1.5 hover:bg-surface-container-highest transition-colors border border-outline-variant/30"
          >
            <span className="material-symbols-outlined text-lg">upload_file</span>
            Raw Upload
          </Link>
        </div>
      </div>

      <ModuleStudioList modules={rows} canDelete={canDelete} />
    </div>
  );
}
