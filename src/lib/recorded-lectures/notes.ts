import "server-only";
import { executeGeminiWithFailover } from "@/lib/questions/gemini-engine";
import { parseAiJson } from "@/lib/ai/latex-json";
import { lightThinking } from "@/lib/ai/gemini-models";
import { buildNotesPrompt, parseNotesResponse } from "./ai/format";
import { SummaryUnavailableError, summaryAiConfigured } from "./summary";

const TIMEOUT_MS = 110_000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new SummaryUnavailableError("The AI took too long. Try again in a minute.", "TIMEOUT")),
        TIMEOUT_MS
      );
    }),
  ]).finally(() => timer && clearTimeout(timer));
}

/**
 * Class notes from what the teacher wrote on the board and dictated.
 * Uses the retained Gemini AI configuration. Never returns made-up notes.
 */
export async function generateLectureNotes(p: {
  source: string;
  title: string;
  subject: string;
  chapter: string;
  language: string;
}): Promise<{ markdown: string; provider: string; model: string }> {
  if (p.source.trim().length < 40) {
    throw new SummaryUnavailableError(
      "The AI found almost nothing written on the board or dictated in this lecture, so there are no notes to make.",
      "INSUFFICIENT"
    );
  }
  const prompt = buildNotesPrompt(p);
  const system = "You write faithful NEET/JEE class notes from a teacher's board writing and dictation. Return strictly JSON.";
  const errors: string[] = [];

  if (!summaryAiConfigured()) {
    throw new SummaryUnavailableError(
      "No AI provider is configured on the server (GEMINI_API_KEY missing).",
      "AI_NOT_CONFIGURED"
    );
  }

  let usedModel = "";
  try {
    const raw = await withTimeout(
      executeGeminiWithFailover(async (client, modelName) => {
        const model = client.getGenerativeModel({
          model: modelName,
          systemInstruction: system,
          generationConfig: { responseMimeType: "application/json", temperature: 0.1, ...lightThinking(modelName, "low") },
        });
        const res = await model.generateContent(prompt);
        usedModel = modelName;
        return res.response.text();
      })
    );
    const parsed = parseNotesResponse(parseAiJson(String(raw).replace(/```json|```/gi, "").trim()));
    if (parsed.ok) return { markdown: parsed.markdown, provider: "gemini", model: usedModel || "gemini" };
    if (parsed.empty) throw new SummaryUnavailableError(parsed.error, "INSUFFICIENT");
    errors.push(parsed.error);
  } catch (err) {
    if (err instanceof SummaryUnavailableError && (err.code === "INSUFFICIENT" || err.code === "TIMEOUT")) throw err;
    errors.push(`Gemini: ${String((err as Error)?.message ?? err).slice(0, 200)}`);
  }

  console.error("[lecture-notes] generation failed:", errors.join(" | "));
  throw new SummaryUnavailableError("The AI could not make the notes right now. Try again shortly.", "AI_FAILED");
}
