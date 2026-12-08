import type { SecurityConfig } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  DEFAULT_SCREEN_PROTECTION_POLICY,
  type ScreenProtectionPolicy,
} from "./screen-protection";

export function extractScreenProtectionPolicy(
  config: Pick<
    SecurityConfig,
    | "protectLiveClasses"
    | "protectRecordedClasses"
    | "protectVideoPlayback"
    | "protectPdfNotesViewer"
    | "protectTestPortal"
    | "protectPyqSection"
    | "protectQuestionPracticeZone"
    | "protectDoubtSection"
    | "protectDppSection"
    | "protectCourseContent"
  >
): ScreenProtectionPolicy {
  return {
    liveClasses: Boolean(config.protectLiveClasses),
    recordedClasses: Boolean(config.protectRecordedClasses),
    videoPlayback: Boolean(config.protectVideoPlayback),
    pdfNotesViewer: Boolean(config.protectPdfNotesViewer),
    testPortal: Boolean(config.protectTestPortal),
    pyqSection: Boolean(config.protectPyqSection),
    questionPracticeZone: Boolean(config.protectQuestionPracticeZone),
    doubtSection: Boolean(config.protectDoubtSection),
    dppSection: Boolean(config.protectDppSection),
    courseContent: Boolean(config.protectCourseContent),
  };
}

export async function getServerScreenProtectionPolicy(): Promise<ScreenProtectionPolicy> {
  try {
    const config = await prisma.securityConfig.upsert({
      where: { id: "singleton" },
      update: {},
      create: { id: "singleton" },
    });
    return extractScreenProtectionPolicy(config);
  } catch (error) {
    console.warn("[ScreenProtection] Failed to load server policy, using defaults:", error);
    return { ...DEFAULT_SCREEN_PROTECTION_POLICY };
  }
}
