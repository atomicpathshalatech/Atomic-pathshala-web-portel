// Client-only offline cache for study-material PDFs.
//
// Stores each file's blob in IndexedDB, which works both in the browser PWA
// and inside the Capacitor Android WebView — so one code path covers web and
// app, with no native plugin needed for files this size (notes / formula
// sheets, typically a few MB). A small metadata registry lets the Downloads
// list show what is saved and open it while offline.

export interface SavedPdfMeta {
  id: string;
  title: string;
  subject: string;
  chapterTitle: string;
  sizeBytes: number;
  savedAt: number;
  expiresAt: number;
}

type StoredPdf = SavedPdfMeta & { blob: Blob };

const DB_NAME = "atomic-offline";
const STORE = "pdfs";
const DB_VERSION = 1;

// A cached copy is trusted only this long; after it the student must
// re-download, which re-checks batch access on the server. A cached file is
// never a permanent licence — keep this in step with the access model.
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function offlineSupported(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        t.oncomplete = () => db.close();
      })
  );
}

function toMeta(rec: StoredPdf): SavedPdfMeta {
  return {
    id: rec.id,
    title: rec.title,
    subject: rec.subject,
    chapterTitle: rec.chapterTitle,
    sizeBytes: rec.sizeBytes,
    savedAt: rec.savedAt,
    expiresAt: rec.expiresAt,
  };
}

export async function savePdf(
  meta: Omit<SavedPdfMeta, "savedAt" | "expiresAt">,
  blob: Blob
): Promise<SavedPdfMeta> {
  const now = Date.now();
  const record: StoredPdf = {
    ...meta,
    sizeBytes: blob.size || meta.sizeBytes,
    savedAt: now,
    expiresAt: now + MAX_AGE_MS,
    blob,
  };
  await run("readwrite", (s) => s.put(record));
  return toMeta(record);
}

export async function getPdfBlob(id: string): Promise<Blob | null> {
  const rec = await run<StoredPdf | undefined>("readonly", (s) => s.get(id));
  if (!rec) return null;
  if (rec.expiresAt < Date.now()) {
    await deletePdf(id).catch(() => {});
    return null;
  }
  return rec.blob ?? null;
}

export async function listSaved(): Promise<SavedPdfMeta[]> {
  const all = await run<StoredPdf[]>("readonly", (s) => s.getAll());
  const now = Date.now();
  return all
    .filter((r) => r.expiresAt >= now)
    .map(toMeta)
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function deletePdf(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}
