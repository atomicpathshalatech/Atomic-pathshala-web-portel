"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BOX, BOX_GRID, BackToSubjects, SubjectBox, subjectTone } from "./batch-ui";

export type BatchChapterBox = {
  id: string;
  chapterId: string | null;
  title: string;
  status: string;
  subjectTitle: string;
  lectureCount: number;
  dppCount: number;
  testCount: number;
  sessionCount: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Content tab: one box per subject; opening a subject shows its chapters as boxes. */
export function BatchContentBoard({
  chapters,
  batchId,
  canRemove = false,
}: {
  chapters: BatchChapterBox[];
  batchId?: string;
  canRemove?: boolean;
}) {
  const router = useRouter();
  const subjects = Array.from(new Set(chapters.map((c) => c.subjectTitle))).sort();
  const [open, setOpen] = useState<string | null>(subjects.length === 1 ? subjects[0]! : null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRemove = async (e: React.MouseEvent, c: BatchChapterBox) => {
    e.preventDefault();
    e.stopPropagation();
    if (!batchId || removingId) return;
    if (
      !window.confirm(
        `Remove "${c.title}" from this batch?\n\nThe chapter, its lectures, DPPs, tests, and other batches will stay safe in the central library.`
      )
    ) {
      return;
    }
    setRemovingId(c.id);
    setErrorMsg(null);
    try {
      let res = await fetch(`/api/team/batches/${batchId}/chapter-assignments/${c.id}`, {
        method: "DELETE",
      });
      let j = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const confirmForce = window.confirm(
          `${j.error || "An active live class is in progress in this chapter."}\n\nForce remove this chapter from the batch anyway?`
        );
        if (!confirmForce) return;
        res = await fetch(`/api/team/batches/${batchId}/chapter-assignments/${c.id}?force=1`, {
          method: "DELETE",
        });
        j = await res.json().catch(() => ({}));
      }
      if (!res.ok || !j.success) {
        throw new Error(j.error || "Could not remove chapter from batch.");
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not remove chapter from batch.");
    } finally {
      setRemovingId(null);
    }
  };

  if (!open || !subjects.includes(open)) {
    return (
      <div className={BOX_GRID}>
        {subjects.map((s) => {
          const list = chapters.filter((c) => c.subjectTitle === s);
          const lectures = list.reduce((n, c) => n + c.lectureCount, 0);
          return (
            <SubjectBox
              key={s}
              subject={s}
              onClick={() => setOpen(s)}
              lines={[plural(list.length, "chapter"), plural(lectures, "lecture")]}
            />
          );
        })}
      </div>
    );
  }

  const list = chapters.filter((c) => c.subjectTitle === open);
  const tone = subjectTone(open);
  return (
    <div className="space-y-3">
      {subjects.length > 1 && <BackToSubjects subject={open} onBack={() => setOpen(null)} />}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          {errorMsg}
        </div>
      )}
      <div className={BOX_GRID}>
        {list.map((c) => (
          <div key={c.id} className={`${BOX} ${tone.ring} hover:shadow-md flex flex-col gap-2 relative`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${tone.chip}`}>{c.subjectTitle}</span>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-slate-500">{c.status.replace(/_/g, " ").toLowerCase()}</span>
                {canRemove && batchId && (
                  <button
                    type="button"
                    disabled={removingId === c.id}
                    onClick={(e) => handleRemove(e, c)}
                    title="Remove chapter from this batch"
                    className="inline-flex items-center gap-0.5 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[12px]">link_off</span>
                    {removingId === c.id ? "Removing..." : "Remove"}
                  </button>
                )}
              </div>
            </div>
            <Link href={`/team/chapters/${c.id}`} className="flex flex-col gap-1 flex-1">
              <p className="font-bold text-sm text-slate-900 dark:text-white leading-snug line-clamp-2 hover:text-primary">{c.title}</p>
              {c.chapterId && <p className="text-[11px] font-mono text-slate-400">#{c.chapterId}</p>}
              <div className="mt-auto pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-4 gap-1 text-center">
                {[
                  ["Lectures", c.lectureCount],
                  ["DPPs", c.dppCount],
                  ["Tests", c.testCount],
                  ["Classes", c.sessionCount],
                ].map(([k, v]) => (
                  <div key={k as string}>
                    <p className="text-sm font-black text-slate-900 dark:text-white tabular-nums">{v}</p>
                    <p className="text-[10px] text-slate-500">{k}</p>
                  </div>
                ))}
              </div>
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
