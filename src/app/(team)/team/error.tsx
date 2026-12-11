"use client";

import { SectionError } from "@/components/common/SectionError";

export default function TeamSectionError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SectionError {...props} section="team" />;
}
