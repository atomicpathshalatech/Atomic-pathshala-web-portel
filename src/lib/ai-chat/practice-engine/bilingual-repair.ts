import { studioProviderRouter } from "@/lib/ai-studio";
import { generateWithFallbackProviders } from "@/lib/ai-chat/multi-provider-fallback";
import { inspectMissingBilingualFields, validateRichQuestion } from "./validator";
import { bilingualMetrics } from "./bilingual-metrics";
import { formatTerminologyHint } from "./terminology";
import type { RichBilingualQuestion } from "./types";

export interface RepairOutcome {
  repaired: boolean;
  question: RichBilingualQuestion;
  missingFields: string[];
  usedRepairCall: boolean;
}

/**
 * Targeted, bounded (1-attempt) bilingual repair when an AI provider returns
 * incomplete English or Hindi fields. Never silently accepts incomplete output.
 */
export async function repairBilingualQuestion(
  candidate: RichBilingualQuestion,
  opts: {
    customTranslator?: (prompt: string) => Promise<string | null>;
    timeoutMs?: number;
  } = {}
): Promise<RepairOutcome> {
  const initialOutcome = validateRichQuestion(candidate, { requireBilingual: true });
  const missingFields = inspectMissingBilingualFields(initialOutcome.question);
  bilingualMetrics.recordEvaluation(missingFields);

  if (initialOutcome.valid && missingFields.length === 0) {
    return {
      repaired: true,
      question: initialOutcome.question,
      missingFields: [],
      usedRepairCall: false,
    };
  }

  // Only attempt bilingual repair if non-language structural validation passed or only language fields are missing
  const termHint = formatTerminologyHint(initialOutcome.question.subject || "");
  const prompt = `Complete ONLY the missing bilingual fields (${missingFields.join(", ")}) for this NEET/JEE science question.
Preserve all existing facts, numbers, units, chemical formulas, negation polarity (NOT/EXCEPT), and correctIndex (${initialOutcome.question.correctIndex}).
English must be natural scientific English; Hindi must be natural educational Hindi (Devanagari, not transliteration).${termHint ? `\nNCERT Hindi Terminology Dictionary: ${termHint}` : ""}
Return ONLY valid JSON object with the repaired fields:
${JSON.stringify({
  questionType: initialOutcome.question.questionType,
  textEn: initialOutcome.question.textEn,
  textHi: initialOutcome.question.textHi,
  assertionEn: initialOutcome.question.assertionEn,
  assertionHi: initialOutcome.question.assertionHi,
  reasonEn: initialOutcome.question.reasonEn,
  reasonHi: initialOutcome.question.reasonHi,
  statementsBilingual: initialOutcome.question.statementsBilingual,
  columnIBilingual: initialOutcome.question.columnIBilingual,
  columnIIBilingual: initialOutcome.question.columnIIBilingual,
  optionsEn: initialOutcome.question.optionsEn || initialOutcome.question.options,
  optionsHi: initialOutcome.question.optionsHi,
  passageEn: initialOutcome.question.passageEn || initialOutcome.question.passage,
  passageHi: initialOutcome.question.passageHi,
  conceptEn: initialOutcome.question.conceptEn,
  conceptHi: initialOutcome.question.conceptHi,
  solutionEn: initialOutcome.question.solutionEn || initialOutcome.question.explanation,
  solutionHi: initialOutcome.question.solutionHi || initialOutcome.question.explanationHi,
  distractorAnalysis: initialOutcome.question.distractorAnalysis,
})}`;

  let rawResponse: string | null = null;
  try {
    if (opts.customTranslator) {
      rawResponse = await opts.customTranslator(prompt);
    } else {
      try {
        const res = await Promise.race([
          studioProviderRouter.generateText({
            systemPrompt: "You are a NEET/JEE bilingual assessment translator. Output strict JSON only.",
            prompt,
            taskType: "TOPIC_ANALYSIS",
            responseFormat: "json",
            temperature: 0.1,
            maxTokens: 1800,
            feature: "BILINGUAL_REPAIR",
            userId: "system",
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Repair timeout")), opts.timeoutMs ?? 8000)
          ),
        ]);
        rawResponse = res.text;
      } catch {
        rawResponse = await generateWithFallbackProviders({
          systemInstruction: "You are a NEET/JEE bilingual assessment translator. Output strict JSON only.",
          promptText: prompt,
          jsonMode: true,
          temperature: 0.1,
          maxTokens: 1800,
          timeoutMs: opts.timeoutMs ?? 8000,
        });
      }
    }
  } catch {
    bilingualMetrics.recordRepairAttempt(false);
    return {
      repaired: false,
      question: initialOutcome.question,
      missingFields,
      usedRepairCall: true,
    };
  }

  if (!rawResponse) {
    bilingualMetrics.recordRepairAttempt(false);
    return {
      repaired: false,
      question: initialOutcome.question,
      missingFields,
      usedRepairCall: true,
    };
  }

  try {
    const start = rawResponse.indexOf("{");
    const end = rawResponse.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error("No JSON in repair response");
    const patch = JSON.parse(rawResponse.slice(start, end + 1)) as Partial<RichBilingualQuestion>;

    const merged: RichBilingualQuestion = {
      ...initialOutcome.question,
      ...(patch.textEn?.trim() ? { textEn: patch.textEn.trim(), text: patch.textEn.trim() } : {}),
      ...(patch.textHi?.trim() ? { textHi: patch.textHi.trim() } : {}),
      ...(patch.assertionEn?.trim() ? { assertionEn: patch.assertionEn.trim(), assertionText: patch.assertionEn.trim() } : {}),
      ...(patch.assertionHi?.trim() ? { assertionHi: patch.assertionHi.trim() } : {}),
      ...(patch.reasonEn?.trim() ? { reasonEn: patch.reasonEn.trim(), reasonText: patch.reasonEn.trim() } : {}),
      ...(patch.reasonHi?.trim() ? { reasonHi: patch.reasonHi.trim() } : {}),
      ...(Array.isArray(patch.statementsBilingual) && patch.statementsBilingual.length > 0
        ? { statementsBilingual: patch.statementsBilingual }
        : {}),
      ...(Array.isArray(patch.columnIBilingual) && patch.columnIBilingual.length > 0
        ? { columnIBilingual: patch.columnIBilingual }
        : {}),
      ...(Array.isArray(patch.columnIIBilingual) && patch.columnIIBilingual.length > 0
        ? { columnIIBilingual: patch.columnIIBilingual }
        : {}),
      ...(Array.isArray(patch.optionsEn) && patch.optionsEn.length === 4
        ? { optionsEn: patch.optionsEn, options: patch.optionsEn }
        : {}),
      ...(Array.isArray(patch.optionsHi) && patch.optionsHi.length === 4
        ? { optionsHi: patch.optionsHi }
        : {}),
      ...(patch.passageEn?.trim() ? { passageEn: patch.passageEn.trim(), passage: patch.passageEn.trim() } : {}),
      ...(patch.passageHi?.trim() ? { passageHi: patch.passageHi.trim() } : {}),
      ...(patch.conceptEn?.trim() ? { conceptEn: patch.conceptEn.trim() } : {}),
      ...(patch.conceptHi?.trim() ? { conceptHi: patch.conceptHi.trim() } : {}),
      ...(patch.solutionEn?.trim() ? { solutionEn: patch.solutionEn.trim() } : {}),
      ...(patch.solutionHi?.trim() ? { solutionHi: patch.solutionHi.trim() } : {}),
      ...(Array.isArray(patch.distractorAnalysis) && patch.distractorAnalysis.length > 0
        ? { distractorAnalysis: patch.distractorAnalysis }
        : {}),
    };

    const revalidated = validateRichQuestion(merged, { requireBilingual: true });
    const remaining = inspectMissingBilingualFields(revalidated.question);
    const ok = revalidated.valid && remaining.length === 0;
    bilingualMetrics.recordRepairAttempt(ok);
    return {
      repaired: ok,
      question: revalidated.question,
      missingFields: remaining,
      usedRepairCall: true,
    };
  } catch {
    bilingualMetrics.recordRepairAttempt(false);
    return {
      repaired: false,
      question: initialOutcome.question,
      missingFields,
      usedRepairCall: true,
    };
  }
}
