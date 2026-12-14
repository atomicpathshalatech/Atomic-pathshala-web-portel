import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";

export interface FallbackGenerationOptions {
  systemInstruction: string;
  promptText: string;
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

function cleanEnvKey(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Cross-provider fallback used when all configured Gemini keys are exhausted,
 * rate-limited, or blocked. Tries Groq, OpenAI, and Anthropic in order using
 * keys already configured in the server environment.
 */
export async function generateWithFallbackProviders(
  opts: FallbackGenerationOptions
): Promise<string | null> {
  const timeoutMs = Math.min(opts.timeoutMs ?? 12_000, 15_000);
  const maxTokens = opts.maxTokens ?? 8192;
  const temperature = opts.temperature ?? 0.2;

  const groqKey = cleanEnvKey(process.env.GROQ_API_KEY || process.env.GROQ_KEY);
  const openAiKey = cleanEnvKey(process.env.OPENAI_API_KEY || process.env.OPEN_AI_API_KEY);
  const anthropicKey = cleanEnvKey(process.env.ANTHROPIC_API_KEY);

  // 1. Groq (fast, low-latency, OpenAI-compatible)
  if (groqKey) {
    const groqModels = [
      process.env.GROQ_QUIZ_MODEL || "openai/gpt-oss-120b",
      "llama-3.1-8b-instant",
    ];
    for (const model of groqModels) {
      try {
        const client = new OpenAI({
          apiKey: groqKey,
          baseURL: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
          timeout: timeoutMs,
        });
        const completion = await client.chat.completions.create({
          model,
          messages: [
            { role: "system", content: opts.systemInstruction },
            { role: "user", content: opts.promptText },
          ],
          temperature,
          max_tokens: Math.min(maxTokens, 8192),
          ...(opts.jsonMode ? { response_format: { type: "json_object" as const } } : {}),
        });
        const text = completion.choices[0]?.message?.content?.trim();
        if (text) return text;
      } catch (err) {
        console.warn(`[AI Fallback] Groq (${model}) failed:`, err instanceof Error ? err.message : err);
      }
    }
  }

  // 2. OpenAI
  if (openAiKey) {
    try {
      const client = new OpenAI({ apiKey: openAiKey, timeout: timeoutMs });
      const model = process.env.OPENAI_QUIZ_MODEL || "gpt-4o-mini";
      const completion = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: opts.systemInstruction },
          { role: "user", content: opts.promptText },
        ],
        temperature,
        max_tokens: Math.min(maxTokens, 16384),
        ...(opts.jsonMode ? { response_format: { type: "json_object" as const } } : {}),
      });
      const text = completion.choices[0]?.message?.content?.trim();
      if (text) return text;
    } catch (err) {
      console.warn("[AI Fallback] OpenAI failed:", err instanceof Error ? err.message : err);
    }
  }

  // 3. Anthropic Claude
  if (anthropicKey) {
    try {
      const client = new Anthropic({ apiKey: anthropicKey, timeout: timeoutMs });
      const model = process.env.ANTHROPIC_QUIZ_MODEL || "claude-3-5-haiku-latest";
      const res = await client.messages.create({
        model,
        max_tokens: Math.min(maxTokens, 8192),
        temperature,
        system: opts.systemInstruction,
        messages: [{ role: "user", content: opts.promptText }],
      });
      const text = res.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (text) return text;
    } catch (err) {
      console.warn("[AI Fallback] Anthropic failed:", err instanceof Error ? err.message : err);
    }
  }

  return null;
}
