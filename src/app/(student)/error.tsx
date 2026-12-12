"use client";

import { SectionError } from "@/components/common/SectionError";

export default function StudentSectionError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SectionError {...props} section="student" />;
}
