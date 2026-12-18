import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import {
  classifyProviderFailure,
  maskApiKey,
  parseProviderKeyList,
  providerKeyHealth,
} from "@/lib/ai/provider-health";

export interface FallbackGenerationOptions {
  systemInstruction: string;
  promptText: string;
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

/**
 * Cross-provider fallback used when Gemini keys are cooling down or unavailable.
 * Rotates across multi-key pools for Groq, OpenAI, and Anthropic with
 * per-key health tracking and Retry-After cooldowns.
 */
export async function generateWithFallbackProviders(
  opts: FallbackGenerationOptions
): Promise<string | null> {
  const timeoutMs = Math.min(opts.timeoutMs ?? 25_000, 35_000);
  const maxTokens = opts.maxTokens ?? 8192;
  const temperature = opts.temperature ?? 0.2;

  const groqKeys = providerKeyHealth.selectEligibleKeys(
    "GROQ",
    parseProviderKeyList([process.env.GROQ_API_KEYS, process.env.GROQ_API_KEY, process.env.GROQ_KEY].filter(Boolean).join(",")),
    true
  );
  const openAiKeys = providerKeyHealth.selectEligibleKeys(
    "OPENAI",
    parseProviderKeyList([process.env.OPENAI_API_KEYS, process.env.OPENAI_API_KEY, process.env.OPEN_AI_API_KEY].filter(Boolean).join(",")),
    true
  );
  const anthropicKeys = providerKeyHealth.selectEligibleKeys(
    "ANTHROPIC",
    parseProviderKeyList([process.env.ANTHROPIC_API_KEYS, process.env.ANTHROPIC_API_KEY].filter(Boolean).join(",")),
    true
  );

  // 1. Groq (fast, low-latency, OpenAI-compatible)
  for (const groqKey of groqKeys) {
    const groqModels = [
      process.env.GROQ_QUIZ_MODEL || "openai/gpt-oss-120b",
      "llama-3.3-70b-versatile",
    ];
    for (const model of groqModels) {
      const t0 = Date.now();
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
        if (text) {
          providerKeyHealth.recordSuccess("GROQ", groqKey, { model, latencyMs: Date.now() - t0 });
          return text;
        }
      } catch (err) {
        const classified = classifyProviderFailure({ provider: "GROQ", error: err });
        providerKeyHealth.recordFailure("GROQ", groqKey, classified, { model, latencyMs: Date.now() - t0 });
        console.warn(
          `[AI Fallback] Groq (${maskApiKey(groqKey)}, ${model}) failed [${classified.status}]:`,
          classified.message
        );
        if (classified.keyScoped && !classified.retryable) break;
      }
    }
  }

  // 2. OpenAI
  for (const openAiKey of openAiKeys) {
    const model = process.env.OPENAI_QUIZ_MODEL || "gpt-4o-mini";
    const t0 = Date.now();
    try {
      const client = new OpenAI({ apiKey: openAiKey, timeout: timeoutMs });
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
      if (text) {
        providerKeyHealth.recordSuccess("OPENAI", openAiKey, { model, latencyMs: Date.now() - t0 });
        return text;
      }
    } catch (err) {
      const classified = classifyProviderFailure({ provider: "OPENAI", error: err });
      providerKeyHealth.recordFailure("OPENAI", openAiKey, classified, { model, latencyMs: Date.now() - t0 });
      console.warn(
        `[AI Fallback] OpenAI (${maskApiKey(openAiKey)}, ${model}) failed [${classified.status}]:`,
        classified.message
      );
    }
  }

  // 3. Anthropic Claude
  for (const anthropicKey of anthropicKeys) {
    const model = process.env.ANTHROPIC_QUIZ_MODEL || "claude-3-5-haiku-latest";
    const t0 = Date.now();
    try {
      const client = new Anthropic({ apiKey: anthropicKey, timeout: timeoutMs });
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
      if (text) {
        providerKeyHealth.recordSuccess("ANTHROPIC", anthropicKey, { model, latencyMs: Date.now() - t0 });
        return text;
      }
    } catch (err) {
      const classified = classifyProviderFailure({ provider: "ANTHROPIC", error: err });
      providerKeyHealth.recordFailure("ANTHROPIC", anthropicKey, classified, { model, latencyMs: Date.now() - t0 });
      console.warn(
        `[AI Fallback] Anthropic (${maskApiKey(anthropicKey)}, ${model}) failed [${classified.status}]:`,
        classified.message
      );
    }
  }

  return null;
}
