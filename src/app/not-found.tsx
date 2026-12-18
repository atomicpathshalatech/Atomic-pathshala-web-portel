import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full text-center space-y-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-8 shadow-sm">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
          <span className="material-symbols-outlined text-3xl">search_off</span>
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600 dark:text-blue-400">
            404 — Page Not Found
          </p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Yeh page available nahi hai
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Ho sakta hai link galat ho ya yeh content remove/move kar diya gaya ho.
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-2">
          <Link
            href="/dashboard"
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition"
          >
            Go to Dashboard
          </Link>
          <Link
            href="/"
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold transition"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
