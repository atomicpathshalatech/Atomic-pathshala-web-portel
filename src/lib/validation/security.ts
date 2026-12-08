import { z } from "zod";

export const SECURITY_POLICY_OPTIONS = ["SINGLE_SESSION", "MULTI_SESSION"] as const;

export const screenProtectionUpdateSchema = z
  .object({
    liveClasses: z.boolean().optional(),
    recordedClasses: z.boolean().optional(),
    videoPlayback: z.boolean().optional(),
    pdfNotesViewer: z.boolean().optional(),
    testPortal: z.boolean().optional(),
    pyqSection: z.boolean().optional(),
    questionPracticeZone: z.boolean().optional(),
    doubtSection: z.boolean().optional(),
    dppSection: z.boolean().optional(),
    courseContent: z.boolean().optional(),
  })
  .strict();

export const securityConfigUpdateSchema = z
  .object({
    policy: z.enum(SECURITY_POLICY_OPTIONS).optional(),
    screenProtection: screenProtectionUpdateSchema.optional(),
  })
  .refine((data) => data.policy !== undefined || data.screenProtection !== undefined, {
    message: "At least one setting must be provided.",
  });

export type SecurityConfigUpdateInput = z.infer<typeof securityConfigUpdateSchema>;
export type ScreenProtectionUpdateInput = z.infer<typeof screenProtectionUpdateSchema>;
