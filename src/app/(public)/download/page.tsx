import type { Metadata } from "next";
import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import { LEGAL } from "@/components/legal/LegalPage";
import { getLatestRelease, releaseDownloadUrl } from "@/lib/apps/releases";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Download the Windows App — Atomic Pathshala",
  description: "Atomic Pathshala for Windows 10 and 11: live classes, recorded lectures, notes, DPPs and tests on your computer.",
  alternates: { canonical: `${LEGAL.site}/download` },
};

/** Public download page for the Windows app; always the build named in apps/windows/latest.json. */
export default async function DownloadPage() {
  const release = await getLatestRelease("windows");
  const size = release?.sizeBytes ? `${Math.round(release.sizeBytes / (1024 * 1024))} MB` : null;
  const date = release?.publishedAt
    ? new Date(release.publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })
    : null;

  return (
    <div className="min-h-screen bg-white text-slate-800">
      <Navbar />
      <main className="mx-auto max-w-3xl px-4 pb-16 pt-20 sm:px-6 md:pt-24 lg:px-8">
        <img src="/icon.png" alt="" className="h-16 w-16 rounded-2xl border border-slate-200" />
        <h1 className="mt-4 text-2xl font-bold text-slate-900 sm:text-3xl">Atomic Pathshala for Windows</h1>
        <p className="mt-2 text-base text-slate-700">Live classes, recorded lectures, notes, DPPs and tests on your computer.</p>
        <p lang="hi" className="mt-1 text-base text-slate-700">लाइव क्लास, रिकॉर्डेड लेक्चर, नोट्स, DPP और टेस्ट — अब आपके कंप्यूटर पर।</p>

        {release ? (
          <>
            <a href={releaseDownloadUrl(release)} className="mt-6 inline-block rounded-xl bg-blue-700 px-6 py-3 text-base font-semibold text-white hover:bg-blue-800">
              Download for Windows
            </a>
            <p className="mt-2 text-sm text-slate-500">{[`Version ${release.version}`, size, date].filter(Boolean).join(" · ")}</p>
          </>
        ) : (
          <p className="mt-6 rounded-xl bg-slate-50 p-4 text-sm">The Windows app isn&apos;t available right now. Please try again later.</p>
        )}

        <h2 className="mt-10 text-lg font-semibold text-slate-900">Install</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-slate-700">
          <li>Open the downloaded file. It installs by itself; no administrator password is needed.</li>
          <li>Atomic Pathshala opens. Sign in with the same account you use on the website.</li>
          <li>Next time, open it from the Start Menu or the desktop icon.</li>
        </ol>

        <h2 className="mt-8 text-lg font-semibold text-slate-900">Your computer needs</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-700">
          <li>Windows 10 or Windows 11, 64-bit</li>
          <li>An internet connection</li>
        </ul>

        <h2 className="mt-8 text-lg font-semibold text-slate-900">Updates</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-700">
          New versions download in the background and install when you close the app. Your sign-in stays.
        </p>
        <p className="mt-8 text-sm text-slate-700">
          Trouble installing? Write to <a className="text-blue-700 underline" href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>. Download only from this page.
        </p>
      </main>
      <Footer />
    </div>
  );
}
