import "server-only";
import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { readGeminiKeys } from "@/lib/ai/gemini-models";
import {
  classifyProviderFailure,
  parseProviderKeyList,
  providerKeyHealth,
  type AiProviderName,
} from "@/lib/ai/provider-health";
import { StudioProviderError, StudioTextRequest } from "../types";

export interface RawTextAdapterResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

function cleanEnvKey(envKeyRef: string): string | null {
  const raw = process.env[envKeyRef];
  if (!raw) return null;
  let k = raw.trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k.length > 0 ? k : null;
}

function toStudioError(err: unknown, provider: string): StudioProviderError {
  if (err instanceof StudioProviderError) return err;
  const classified = classifyProviderFailure({
    provider: provider as AiProviderName,
    error: err,
  });
  const code =
    classified.status === "RATE_LIMITED"
      ? "RATE_LIMIT"
      : classified.status === "QUOTA_EXHAUSTED" || classified.status === "BILLING_RESTRICTED"
        ? "QUOTA_EXCEEDED"
        : classified.status === "NETWORK_ERROR"
          ? "TIMEOUT"
          : classified.status === "AUTH_FAILED" || classified.status === "PERMISSION_DENIED"
            ? "AUTH_ERROR"
            : "PROVIDER_UNAVAILABLE";
  return new StudioProviderError(classified.message, code, provider, classified.retryable);
}

export function isEnvKeyConfigured(envKeyRef: string): boolean {
  if (envKeyRef === "GEMINI_API_KEY" || envKeyRef === "GEMINI_API_KEYS") {
    return Boolean(cleanEnvKey(envKeyRef)) || readGeminiKeys().length > 0;
  }
  return Boolean(cleanEnvKey(envKeyRef));
}

export async function invokeTextProvider(params: {
  provider: string;
  modelId: string;
  envKeyRef: string;
  request: StudioTextRequest;
}): Promise<RawTextAdapterResult> {
  const { provider, modelId, envKeyRef, request } = params;
  const start = Date.now();

  try {
    if (provider === "GEMINI") {
      const directKeys = parseProviderKeyList(process.env[envKeyRef]);
      const allKeys = Array.from(new Set([...directKeys, ...readGeminiKeys()]));
      const keys = providerKeyHealth.selectEligibleKeys("GEMINI", allKeys, true);
      if (keys.length === 0) {
        throw new StudioProviderError(`Missing Gemini key (${envKeyRef})`, "NOT_CONFIGURED", provider, true);
      }
      let lastErr: unknown;
      for (const key of keys) {
        const t0 = Date.now();
        try {
          const genAI = new GoogleGenerativeAI(key);
          const model = genAI.getGenerativeModel({
            model: modelId,
            ...(request.systemPrompt ? { systemInstruction: request.systemPrompt } : {}),
            generationConfig: {
              ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
              ...(request.maxTokens !== undefined ? { maxOutputTokens: request.maxTokens } : {}),
              ...(request.responseFormat === "json" ? { responseMimeType: "application/json" } : {}),
            },
          });
          const result = await model.generateContent(request.prompt);
          const response = result.response;
          const text = response.text();
          const usage = response.usageMetadata;
          const latencyMs = Date.now() - t0;
          providerKeyHealth.recordSuccess("GEMINI", key, { model: modelId, latencyMs });
          return {
            text,
            inputTokens: usage?.promptTokenCount ?? Math.ceil(request.prompt.length / 4),
            outputTokens: usage?.candidatesTokenCount ?? Math.ceil(text.length / 4),
            durationMs: Date.now() - start,
          };
        } catch (err) {
          lastErr = err;
          const classified = classifyProviderFailure({ provider: "GEMINI", error: err });
          providerKeyHealth.recordFailure("GEMINI", key, classified, { model: modelId, latencyMs: Date.now() - t0 });
          if (!classified.keyScoped && classified.status !== "RATE_LIMITED") {
            throw err;
          }
        }
      }
      throw lastErr;
    }

    if (provider === "OPENAI" || provider === "XAI_GROK" || provider === "GROQ") {
      const pName = provider as AiProviderName;
      const rawKeys = parseProviderKeyList(process.env[envKeyRef]);
      const keys = providerKeyHealth.selectEligibleKeys(pName, rawKeys, true);
      if (keys.length === 0) {
        throw new StudioProviderError(`Missing key (${envKeyRef})`, "NOT_CONFIGURED", provider, true);
      }
      const baseURL =
        provider === "XAI_GROK"
          ? process.env.XAI_BASE_URL || process.env.GROK_BASE_URL || "https://api.x.ai/v1"
          : provider === "GROQ"
            ? process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1"
            : undefined;

      const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
      if (request.systemPrompt) messages.push({ role: "system", content: request.systemPrompt });
      messages.push({ role: "user", content: request.prompt });

      let lastErr: unknown;
      for (const apiKey of keys) {
        const t0 = Date.now();
        try {
          const client = new OpenAI({ apiKey, ...(baseURL ? { baseURL } : {}) });
          const completion = await client.chat.completions.create({
            model: modelId,
            messages,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
            ...(request.responseFormat === "json" ? { response_format: { type: "json_object" } } : {}),
          });
          const text = completion.choices[0]?.message?.content ?? "";
          providerKeyHealth.recordSuccess(pName, apiKey, { model: modelId, latencyMs: Date.now() - t0 });
          return {
            text,
            inputTokens: completion.usage?.prompt_tokens ?? Math.ceil(request.prompt.length / 4),
            outputTokens: completion.usage?.completion_tokens ?? Math.ceil(text.length / 4),
            durationMs: Date.now() - start,
          };
        } catch (err) {
          lastErr = err;
          const classified = classifyProviderFailure({ provider: pName, error: err });
          providerKeyHealth.recordFailure(pName, apiKey, classified, { model: modelId, latencyMs: Date.now() - t0 });
          if (!classified.keyScoped) throw err;
        }
      }
      throw lastErr;
    }

    if (provider === "ANTHROPIC") {
      const rawKeys = parseProviderKeyList(process.env[envKeyRef]);
      const keys = providerKeyHealth.selectEligibleKeys("ANTHROPIC", rawKeys, true);
      if (keys.length === 0) {
        throw new StudioProviderError(`Missing Anthropic key (${envKeyRef})`, "NOT_CONFIGURED", provider, true);
      }
      let lastErr: unknown;
      for (const apiKey of keys) {
        const t0 = Date.now();
        try {
          const client = new Anthropic({ apiKey });
          const res = await client.messages.create({
            model: modelId,
            max_tokens: request.maxTokens ?? 2048,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            ...(request.systemPrompt ? { system: request.systemPrompt } : {}),
            messages: [{ role: "user", content: request.prompt }],
          });
          const text = res.content
            .filter((b): b is Anthropic.TextBlock => b.type === "text")
            .map((b) => b.text)
            .join("\n");
          providerKeyHealth.recordSuccess("ANTHROPIC", apiKey, { model: modelId, latencyMs: Date.now() - t0 });
          return {
            text,
            inputTokens: res.usage?.input_tokens ?? Math.ceil(request.prompt.length / 4),
            outputTokens: res.usage?.output_tokens ?? Math.ceil(text.length / 4),
            durationMs: Date.now() - start,
          };
        } catch (err) {
          lastErr = err;
          const classified = classifyProviderFailure({ provider: "ANTHROPIC", error: err });
          providerKeyHealth.recordFailure("ANTHROPIC", apiKey, classified, { model: modelId, latencyMs: Date.now() - t0 });
          if (!classified.keyScoped) throw err;
        }
      }
      throw lastErr;
    }

    throw new StudioProviderError(`Unsupported text provider: ${provider}`, "NOT_CONFIGURED", provider, false);
  } catch (err) {
    throw toStudioError(err, provider);
  }
}
