"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { formatBytes } from "@/lib/study-material";
import {
  offlineSupported,
  savePdf,
  getPdfBlob,
  listSaved,
  deletePdf,
  type SavedPdfMeta,
} from "@/lib/offline/pdf-cache";

export interface DownloadRow {
  id: string;
  title: string;
  subject: string;
  chapterTitle: string;
  sizeBytes: number;
}

/**
 * Client-side Downloads list with true offline caching (Point 5). "Save"
 * streams the PDF through the same-origin `?offline=1` endpoint and stores the
 * blob in IndexedDB; a saved file then opens from the device even with no
 * network. When offline, only saved files are shown. A cached copy expires
 * after 30 days (see pdf-cache), after which the student re-downloads and the
 * server re-checks batch access — a cached file is never a standing licence.
 */
export function DownloadsList({ rows }: { rows: DownloadRow[] }) {
  const supported = offlineSupported();
  const [saved, setSaved] = useState<Record<string, SavedPdfMeta>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [online, setOnline] = useState(true);

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  useEffect(() => {
    if (!supported) return;
    listSaved()
      .then((list) => {
        const map: Record<string, SavedPdfMeta> = {};
        for (const m of list) map[m.id] = m;
        setSaved(map);
      })
      .catch(() => {});
  }, [supported]);

  const setBusyFor = (id: string, v: boolean) => setBusy((b) => ({ ...b, [id]: v }));
  const dropSaved = (id: string) =>
    setSaved((s) => {
      const n = { ...s };
      delete n[id];
      return n;
    });

  async function handleSave(row: DownloadRow) {
    if (!supported) {
      toast.error("Offline saving isn't available on this device.");
      return;
    }
    setBusyFor(row.id, true);
    try {
      const res = await fetch(`/api/study-material/${row.id}/file?offline=1`, { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const meta = await savePdf(
        {
          id: row.id,
          title: row.title,
          subject: row.subject,
          chapterTitle: row.chapterTitle,
          sizeBytes: row.sizeBytes,
        },
        blob
      );
      setSaved((s) => ({ ...s, [row.id]: meta }));
      toast.success("Saved for offline");
    } catch {
      toast.error("Couldn't save — check your connection and try again.");
    } finally {
      setBusyFor(row.id, false);
    }
  }

  async function handleOpen(row: DownloadRow) {
    if (saved[row.id]) {
      const blob = await getPdfBlob(row.id).catch(() => null);
      if (blob) {
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return;
      }
      dropSaved(row.id); // expired / evicted
    }
    if (online) {
      window.open(`/api/study-material/${row.id}/file`, "_blank");
    } else {
      toast.error("You're offline and this file isn't saved on this device.");
    }
  }

  async function handleDelete(row: DownloadRow) {
    await deletePdf(row.id).catch(() => {});
    dropSaved(row.id);
    toast.success("Removed from offline");
  }

  // Offline: only files saved on this device can be shown.
  const visibleRows = useMemo(
    () => (online ? rows : rows.filter((r) => saved[r.id])),
    [rows, online, saved]
  );
  const bySubject = useMemo(() => {
    const acc: Record<string, DownloadRow[]> = {};
    for (const r of visibleRows) (acc[r.subject] ||= []).push(r);
    return acc;
  }, [visibleRows]);
  const subjects = useMemo(() => Object.keys(bySubject).sort(), [bySubject]);

  if (subjects.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center">
        <span className="material-symbols-outlined text-3xl text-slate-300">cloud_download</span>
        <p className="mt-2 text-sm font-medium text-slate-500">
          {online ? "No downloadable files yet" : "No offline files saved"}
        </p>
        <p className="text-xs text-slate-400">
          {online
            ? "Your teachers' notes, formula sheets and NCERT PDFs will show up here."
            : "Connect to the internet and tap Save to keep files for offline use."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!online && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          You&apos;re offline — showing only files saved on this device.
        </div>
      )}
      {subjects.map((subject) => (
        <section key={subject} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
          <h2 className="border-b border-slate-100 px-4 py-2.5 text-sm font-bold text-slate-900">
            {subject}
            <span className="ml-2 text-xs font-mono text-slate-400">{bySubject[subject]!.length}</span>
          </h2>
          <ul className="divide-y divide-slate-100">
            {bySubject[subject]!.map((m) => {
              const isSaved = Boolean(saved[m.id]);
              const isBusy = Boolean(busy[m.id]);
              return (
                <li key={m.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="material-symbols-outlined shrink-0 text-xl text-red-500">picture_as_pdf</span>
                  <button type="button" onClick={() => handleOpen(m)} className="min-w-0 flex-1 text-left">
                    <p className="truncate text-sm font-semibold text-slate-900">{m.title}</p>
                    <p className="truncate text-[11px] text-slate-400">
                      {m.chapterTitle} · {formatBytes(m.sizeBytes)}
                      {isSaved ? " · Saved offline" : ""}
                    </p>
                  </button>
                  {isSaved ? (
                    <button
                      type="button"
                      onClick={() => handleDelete(m)}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50"
                    >
                      <span className="material-symbols-outlined text-sm">delete</span>
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy || !supported}
                      onClick={() => handleSave(m)}
                      className="flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-sm">{isBusy ? "hourglass_top" : "download"}</span>
                      {isBusy ? "Saving…" : "Save"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
