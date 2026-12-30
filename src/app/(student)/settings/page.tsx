import type { Metadata } from "next";
import Link from "next/link";
import { requireStudentSession } from "@/lib/auth/session";
import { LogoutButton } from "@/components/student/LogoutButton";
import { DeviceSessionsPanel } from "@/components/student/DeviceSessionsPanel";
import { LocationConsentCard } from "@/components/student/LocationConsentCard";
import { ProfilePhotoUploader } from "@/components/student/ProfilePhotoUploader";
import { CONTACT_LINKS, CONTACT_PHONE, PUBLIC_CONTACT_EMAILS } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Settings",
};

/**
 * Deliberately minimal — read-only account info plus sign-out, plus the
 * profile photo uploader. The mockup had toggles for notification
 * preferences, theme, language, etc., but none of those are backed by a
 * schema field, so rather than build UI that looks functional but does
 * nothing on save, we're shipping just what's real. Preference toggles can
 * be added here once there's a place to persist them.
 */
export default async function SettingsPage() {
  const { session, student, teamPreview } = await requireStudentSession();

  return (
    <div className="space-y-stack-lg max-w-2xl">
      <header>
        <h1 className="font-display-lg text-display-lg-mobile md:text-display-lg text-on-surface">Settings</h1>
        <p className="text-body-lg text-on-surface-variant mt-2">Your account details.</p>
      </header>

      <div className="glass-card rounded-2xl p-5">
        <ProfilePhotoUploader initialPhotoUrl={student.user.photoUrl} name={session.user.name ?? ""} />
      </div>

      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-4 py-2 border-b border-outline-variant/20">
          <span className="text-label-md text-on-surface-variant">Name</span>
          <span className="text-body-md text-on-surface text-right">{session.user.name}</span>
        </div>
        <div className="flex items-center justify-between gap-4 py-2 border-b border-outline-variant/20">
          <span className="text-label-md text-on-surface-variant">Email</span>
          <span className="text-body-md text-on-surface text-right truncate">{session.user.email}</span>
        </div>
        <div className="flex items-center justify-between gap-4 py-2 border-b border-outline-variant/20">
          <span className="text-label-md text-on-surface-variant">Student ID</span>
          <span className="text-body-md text-on-surface text-right">{student.studentIdCode}</span>
        </div>
        <div className="flex items-center justify-between gap-4 py-2">
          <span className="text-label-md text-on-surface-variant">Enrollment Number</span>
          <span className="text-body-md text-on-surface text-right">{student.enrollmentNumber || "—"}</span>
        </div>
      </div>

      <div className="glass-card rounded-xl p-4 flex items-start gap-3 border-l-4 border-l-secondary">
        <span className="material-symbols-outlined text-secondary shrink-0">info</span>
        <div className="text-body-sm text-on-surface-variant space-y-1.5">
          <p>
            To update your name, email or other account details, please contact your batch coordinator —
            self-service editing isn&apos;t available for those yet. Your profile photo above can be changed anytime.
          </p>
          <p>
            Need technical or account support? Email{" "}
            <a href={CONTACT_LINKS.support} className="text-primary font-semibold underline">
              {PUBLIC_CONTACT_EMAILS.support}
            </a>{" "}
            · Call{" "}
            <a href={CONTACT_LINKS.phone} className="text-primary font-semibold underline">
              {CONTACT_PHONE}
            </a>{" "}
            ·{" "}
            <a
              href={CONTACT_LINKS.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary font-semibold underline"
            >
              WhatsApp
            </a>{" "}
            · General enquiries:{" "}
            <a href={CONTACT_LINKS.general} className="text-primary font-semibold underline">
              {PUBLIC_CONTACT_EMAILS.general}
            </a>
          </p>
        </div>
      </div>

      <LocationConsentCard />

      <DeviceSessionsPanel />

      {!teamPreview && (
        <Link
          href="/delete-account"
          className="glass-card rounded-2xl p-4 flex items-center gap-3 border border-red-200 hover:border-red-300 transition"
        >
          <span className="material-symbols-outlined text-red-600 shrink-0">person_remove</span>
          <span className="flex-1 min-w-0">
            <span className="block text-label-md font-bold text-red-700">Delete account</span>
            <span className="block text-body-sm text-on-surface-variant">Close your account and delete your personal data.</span>
          </span>
          <span className="material-symbols-outlined text-on-surface-variant">chevron_right</span>
        </Link>
      )}

      <div className="glass-card rounded-2xl p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="font-headline-md text-headline-md text-on-surface">Sign Out</h2>
          <p className="text-body-sm text-on-surface-variant">You&apos;ll need to log in again to access your account.</p>
        </div>
        <LogoutButton />
      </div>
    </div>
  );
}
