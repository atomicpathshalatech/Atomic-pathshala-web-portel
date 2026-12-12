"use client";

import { SectionError } from "@/components/common/SectionError";

export default function GuruSectionError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SectionError {...props} section="guru" />;
}
