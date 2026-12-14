import { prisma } from "@/lib/db";
import { studioProviderRouter } from "@/lib/ai-studio";
import { hasDevanagari } from "./bilingual-normalizer";
import type { RichBilingualQuestion } from "./types";
import crypto from "crypto";

/**
 * Best-effort on-demand translation & canonical pairing for legacy `hindi`
 * QuestionBank rows that lack an English (`textEn`) counterpart.
 * Preserves the original Hindi record and persists a validated `en` record
 * linked via `canonicalQuestionId` when AI keys are available.
 */
export async function enrichMissingEnglishStatements(
  questions: RichBilingualQuestion[],
  opts: { timeoutMs?: number } = {}
): Promise<void> {
  const missing = questions.filter(
    (q) => (!q.textEn || !q.textEn.trim()) && q.textHi && hasDevanagari(q.textHi)
  );
  if (missing.length === 0) return;

  const batch = missing.slice(0, 6);
  const payload = batch.map((q) => ({
    id: q.id,
    subject: q.subject,
    textHi: q.textHi,
    optionsHi: q.optionsHi || q.options,
  }));

  try {
    const prompt = `Translate these NEET/JEE questions from Hindi to accurate scientific English.
Preserve chemical formulas, symbols, units, and scientific names.
Return ONLY valid JSON: {"translations":[{"id":"...","textEn":"...","optionsEn":["...","...","...","..."]}]}.
Input:
${JSON.stringify(payload)}`;

    const completion = await Promise.race([
      studioProviderRouter.generateText({
        systemPrompt: "You are a precise NEET/JEE bilingual science translator. Output strict JSON only.",
        prompt,
        taskType: "TOPIC_ANALYSIS",
        responseFormat: "json",
        temperature: 0.1,
        maxTokens: 2048,
        feature: "PRACTICE_EN_TRANSLATION",
        userId: "system",
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Translation timeout")), opts.timeoutMs ?? 8000)
      ),
    ]);

    const raw = (completion.text || "").trim();
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end <= start) return;
    const parsed = JSON.parse(raw.slice(start, end + 1)) as {
      translations?: Array<{ id: string; textEn?: string; optionsEn?: string[] }>;
    };
    const byId = new Map((parsed.translations || []).map((t) => [t.id, t]));

    for (const q of batch) {
      const tr = byId.get(q.id);
      const enStem = tr?.textEn?.trim();
      if (!enStem || hasDevanagari(enStem)) continue;

      q.textEn = enStem;
      q.text = enStem;
      if (Array.isArray(tr?.optionsEn) && tr.optionsEn.length === 4 && tr.optionsEn.every((o) => o?.trim())) {
        q.optionsEn = tr.optionsEn.map((o) => o.trim());
      }

      // Persist independent canonical `en` + `hi` pair without overwriting Hindi
      const canonId = `canon_tr_${q.id}`;
      const enHash = crypto.createHash("sha256").update(`${q.subject}|en|${enStem}`).digest("hex");
      await prisma
        .$transaction(async (tx) => {
          await tx.questionBank.update({
            where: { id: q.id },
            data: { canonicalQuestionId: canonId },
          });
          await tx.questionBank.upsert({
            where: { contentHash: enHash },
            update: { canonicalQuestionId: canonId },
            create: {
              canonicalQuestionId: canonId,
              language: "en",
              subject: q.subject,
              chapter: q.chapter ?? null,
              topic: q.topic ?? null,
              text: enStem,
              options: q.optionsEn || q.options,
              correctIndex: q.correctIndex,
              explanation: q.solutionEn || q.explanation || "",
              difficulty: q.difficulty || "Medium",
              source: "AI_TRANSLATED",
              contentHash: enHash,
              questionType: q.questionType || "single_correct",
              validationStatus: "VALIDATED",
              difficultyTier: q.difficultyTier ?? 1,
            },
          });
        })
        .catch(() => {});
    }
  } catch {
    // Non-fatal: if AI provider is unavailable, BilingualQuestionView safely flags missing English
  }
}
