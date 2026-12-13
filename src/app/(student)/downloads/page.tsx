import type { Metadata } from "next";
import Link from "next/link";
import type { StudyMaterialClassExam } from "@prisma/client";
import { requireStudentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { DownloadsList, type DownloadRow } from "@/components/student/DownloadsList";

export const metadata: Metadata = {
  title: "Downloads — Atomic Pathshala",
};

function deriveClassExams(targetExams: (string | null | undefined)[]): StudyMaterialClassExam[] {
  const set = new Set<StudyMaterialClassExam>();
  for (const raw of targetExams) {
    const t = (raw || "").toLowerCase();
    if (t.includes("neet")) set.add("NEET");
    if (t.includes("jee")) set.add("JEE");
    if (t.includes("12")) set.add("CLASS_12");
    if (t.includes("11")) set.add("CLASS_11");
  }
  return set.size ? [...set] : ["NEET", "JEE", "CLASS_11", "CLASS_12"];
}

/**
 * The student's downloadable files — every published study-material PDF in
 * their scope that the uploader left `allowDownload` on. The list itself is a
 * client component (DownloadsList) so each file can be truly saved for offline
 * use (IndexedDB) and opened without a network, not just downloaded once.
 */
export default async function StudentDownloadsPage() {
  const { student } = await requireStudentSession();

  let rows: DownloadRow[] = [];
  try {
    const enrolments = await prisma.batchEnrollment.findMany({
      where: { studentId: student.id, status: "ACTIVE" },
      select: { batch: { select: { targetExam: true } } },
    });
    const allowed = deriveClassExams(enrolments.map((e) => e.batch?.targetExam));
    rows = await prisma.studyMaterial.findMany({
      where: { isPublished: true, allowDownload: true, classExam: { in: allowed } },
      orderBy: [{ subject: "asc" }, { chapterTitle: "asc" }, { title: "asc" }],
      select: { id: true, title: true, subject: true, chapterTitle: true, sizeBytes: true },
      take: 300,
    });
  } catch (e) {
    console.error("[downloads] load failed:", e instanceof Error ? e.message : e);
    rows = [];
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5 lg:max-w-4xl">
      <div className="flex items-baseline justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Downloads</h1>
          <p className="text-xs text-slate-500">Save your study PDFs for offline use.</p>
        </div>
        <Link href="/study-material" className="text-xs font-semibold text-blue-600 hover:text-blue-700">
          Browse all
        </Link>
      </div>

      <DownloadsList rows={rows} />
    </div>
  );
}
