import { prisma } from "@/lib/db";
import { studioProviderRouter } from "@/lib/ai-studio";
import { generateWithFallbackProviders } from "@/lib/ai-chat/multi-provider-fallback";
import { hasDevanagari } from "./bilingual-normalizer";
import { validateRichQuestion } from "./validator";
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
  const missing = questions.filter((q) => {
    if (!q.textHi || !hasDevanagari(q.textHi)) return false;
    const missingStem = !q.textEn || !q.textEn.trim() || hasDevanagari(q.textEn);
    const enOpts = q.optionsEn ?? [];
    const missingOpts = enOpts.length !== 4 || enOpts.some((o) => !o?.trim() || hasDevanagari(o));
    return missingStem || missingOpts;
  });
  if (missing.length === 0) return;

  const chunks: RichBilingualQuestion[][] = [];
  for (let i = 0; i < missing.length; i += 6) {
    chunks.push(missing.slice(i, i + 6));
  }

  await Promise.all(chunks.map((batch) => translateBatch(batch, opts.timeoutMs ?? 12000)));
}

async function translateBatch(
  batch: RichBilingualQuestion[],
  timeoutMs: number
): Promise<void> {
  const payload = batch.map((q) => ({
    id: q.id,
    subject: q.subject,
    textHi: q.textHi,
    optionsHi: q.optionsHi || q.options,
    solutionHi: q.solutionHi || q.explanationHi || "",
    assertionHi: q.assertionHi || "",
    reasonHi: q.reasonHi || "",
  }));

  try {
    const prompt = `Translate these NEET/JEE questions from Hindi to accurate scientific English.
Preserve chemical formulas, symbols, units, and scientific names.
Return ONLY valid JSON: {"translations":[{"id":"...","textEn":"...","optionsEn":["...","...","...","..."],"solutionEn":"...","assertionEn":"...","reasonEn":"..."}]}.
Input:
${JSON.stringify(payload)}`;

    const systemPrompt = "You are a precise NEET/JEE bilingual science translator. Output strict JSON only.";
    let raw = "";
    try {
      const completion = await Promise.race([
        studioProviderRouter.generateText({
          systemPrompt,
          prompt,
          taskType: "TOPIC_ANALYSIS",
          responseFormat: "json",
          temperature: 0.1,
          maxTokens: 2048,
          feature: "PRACTICE_EN_TRANSLATION",
          userId: "system",
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Translation timeout")), timeoutMs)
        ),
      ]);
      raw = (completion.text || "").trim();
    } catch {
      const fbText = await generateWithFallbackProviders({
        systemInstruction: systemPrompt,
        promptText: prompt,
        temperature: 0.1,
        maxTokens: 2048,
        jsonMode: true,
        timeoutMs,
      });
      raw = (fbText || "").trim();
    }

    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end <= start) return;
    const parsed = JSON.parse(raw.slice(start, end + 1)) as {
      translations?: Array<{
        id: string;
        textEn?: string;
        optionsEn?: string[];
        solutionEn?: string;
        assertionEn?: string;
        reasonEn?: string;
      }>;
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
        q.options = q.optionsEn;
      }
      if (tr?.solutionEn?.trim() && !hasDevanagari(tr.solutionEn)) {
        q.solutionEn = tr.solutionEn.trim();
        q.explanation = tr.solutionEn.trim();
      }
      if (tr?.assertionEn?.trim() && !hasDevanagari(tr.assertionEn)) {
        q.assertionEn = tr.assertionEn.trim();
      }
      if (tr?.reasonEn?.trim() && !hasDevanagari(tr.reasonEn)) {
        q.reasonEn = tr.reasonEn.trim();
      }

      const validated = validateRichQuestion(q, { requireBilingual: true });
      if (!validated.valid) continue;

      // Persist independent canonical `en` + `hi` pair without overwriting Hindi
      const canonId = `canon_tr_${q.id}`;
      const enHash = crypto.createHash("sha256").update(`${q.subject}|en|${enStem}`).digest("hex");
      await prisma
        .$transaction(async (tx) => {
          await tx.questionBank.update({
            where: { id: q.id },
            data: { canonicalQuestionId: canonId, language: "hi" },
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
