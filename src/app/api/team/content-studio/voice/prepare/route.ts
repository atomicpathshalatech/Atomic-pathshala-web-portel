import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { prepareNaturalSpeech } from "@/lib/ai-studio/voice/natural-speech";
import { PronunciationRuleInput } from "@/lib/ai-studio/voice/pronunciation";

export const maxDuration = 120;

const prepareSchema = z.object({
  text: z.string().trim().min(3).max(40000),
  language: z.string().trim().optional(),
  voiceProfileId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_VOICE);

    const body = prepareSchema.parse(await req.json());

    // Global pronunciation rules + the profile's own overrides.
    const globalRules = await prisma.pronunciationRule.findMany({
      where: { isActive: true },
      select: { term: true, phonetic: true },
    });
    const rules: PronunciationRuleInput[] = [...globalRules];
    if (body.voiceProfileId) {
      const profile = await prisma.voiceProfile.findUnique({
        where: { id: body.voiceProfileId },
        select: { pronunciationJson: true, language: true },
      });
      const perProfile = (profile?.pronunciationJson as Record<string, string> | null) || null;
      if (perProfile) {
        for (const [term, phonetic] of Object.entries(perProfile)) {
          if (term && phonetic) rules.push({ term, phonetic });
        }
      }
    }

    const result = await prepareNaturalSpeech({
      text: body.text,
      language: body.language,
      rules,
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
    });

    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err);
  }
}
