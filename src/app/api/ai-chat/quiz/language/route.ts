import { NextRequest, NextResponse } from "next/server";
import { normalizePracticeLanguage } from "@/lib/ai-chat/language";
import { fetchQuestionsByCanonicalIds } from "@/lib/ai-chat/practice-engine/progression";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      canonicalIds?: string[];
      language?: string;
    };

    const language = normalizePracticeLanguage(body.language);
    if (!language) {
      return NextResponse.json({ error: "Invalid language. Supported: en, hi." }, { status: 400 });
    }
    if (!Array.isArray(body.canonicalIds) || body.canonicalIds.length === 0) {
      return NextResponse.json({ error: "canonicalIds array is required." }, { status: 400 });
    }

    const { questions, missingHindiIds } = await fetchQuestionsByCanonicalIds(
      body.canonicalIds,
      language
    );

    if (language === "hi" && missingHindiIds.length > 0 && questions.length === 0) {
      return NextResponse.json(
        {
          error: "Hindi translation is not available for these canonical questions.",
          code: "MISSING_HINDI_TRANSLATION",
          missingHindiIds,
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      language,
      questions,
      missingHindiIds,
    });
  } catch (error) {
    console.error("[Quiz Language Switch API]", error);
    return NextResponse.json({ error: "Could not switch quiz language." }, { status: 500 });
  }
}
