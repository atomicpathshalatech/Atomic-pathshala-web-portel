import { generateQuizQuestions } from "@/lib/ai-chat/gemini";

export type ProviderFailureCategory =
  | "INVALID_API_KEY"
  | "QUOTA_EXHAUSTED"
  | "RATE_LIMIT"
  | "PROVIDER_TIMEOUT"
  | "MODEL_UNAVAILABLE"
  | "MALFORMED_REQUEST"
  | "MALFORMED_OUTPUT"
  | "NETWORK_ERROR"
  | "UNKNOWN";

export interface ClassifiedProviderError {
  category: ProviderFailureCategory;
  retryable: boolean;
  shouldFailover: boolean;
  message: string;
}

export interface ProviderGenerateOptions {
  prompt: string;
  systemInstruction?: string;
  requireJson: boolean;
  requireBilingual: boolean;
  timeoutMs: number;
}

export interface ProviderCallResult {
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
  retryCount: number;
  tokenUsage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface AiProviderAdapter {
  name: string;
  model: string;
  supportsJsonMode: boolean;
  supportsBilingual: boolean;
  maxRetries?: number;
  isAvailable?: () => boolean;
  generate: (opts: ProviderGenerateOptions) => Promise<ProviderCallResult>;
}

export function classifyProviderError(err: unknown): ClassifiedProviderError {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  const lower = raw.toLowerCase();

  if (
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid") ||
    lower.includes("invalid api key") ||
    lower.includes("unauthenticated") ||
    lower.includes("permission_denied") ||
    lower.includes("denied access") ||
    lower.includes("401") ||
    lower.includes("403")
  ) {
    return {
      category: "INVALID_API_KEY",
      retryable: false,
      shouldFailover: true,
      message: raw,
    };
  }

  if (
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("resourceexhausted") ||
    lower.includes("insufficient_quota") ||
    lower.includes("402")
  ) {
    return {
      category: "QUOTA_EXHAUSTED",
      retryable: false,
      shouldFailover: true,
      message: raw,
    };
  }

  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("too many requests")) {
    return {
      category: "RATE_LIMIT",
      retryable: true,
      shouldFailover: true,
      message: raw,
    };
  }

  if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("abort")) {
    return {
      category: "PROVIDER_TIMEOUT",
      retryable: true,
      shouldFailover: true,
      message: raw,
    };
  }

  if (
    lower.includes("503") ||
    lower.includes("overloaded") ||
    lower.includes("high demand") ||
    lower.includes("404") ||
    lower.includes("not found") ||
    lower.includes("unavailable")
  ) {
    return {
      category: "MODEL_UNAVAILABLE",
      retryable: true,
      shouldFailover: true,
      message: raw,
    };
  }

  if (lower.includes("400") || lower.includes("malformed") || lower.includes("invalid argument")) {
    return {
      category: "MALFORMED_REQUEST",
      retryable: false,
      shouldFailover: false,
      message: raw,
    };
  }

  if (
    lower.includes("econnreset") ||
    lower.includes("etimedout") ||
    lower.includes("enotfound") ||
    lower.includes("network") ||
    lower.includes("fetch failed")
  ) {
    return {
      category: "NETWORK_ERROR",
      retryable: true,
      shouldFailover: true,
      message: raw,
    };
  }

  return {
    category: "UNKNOWN",
    retryable: true,
    shouldFailover: true,
    message: raw,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createDefaultProductionAdapter(): AiProviderAdapter {
  return {
    name: "GEMINI_MULTI_PROVIDER",
    model: process.env.GEMINI_PRIMARY_QUIZ_MODEL || "gemini-3.1-flash-lite",
    supportsJsonMode: true,
    supportsBilingual: true,
    // generateQuizQuestions already rotates across all Gemini models, keys, and Groq/OpenAI/Anthropic fallbacks
    maxRetries: 0,
    generate: async (opts) => {
      const t0 = Date.now();
      const text = await generateQuizQuestions(opts.prompt, {
        attemptTimeoutMs: Math.min(opts.timeoutMs, 18_000),
      });
      return {
        text,
        provider: "GEMINI_MULTI_PROVIDER",
        model: process.env.GEMINI_PRIMARY_QUIZ_MODEL || "gemini-3.1-flash-lite",
        latencyMs: Date.now() - t0,
        retryCount: 0,
      };
    },
  };
}

/**
 * Executes a generation call across normalized provider adapters with:
 * - Capability checks (JSON mode, bilingual support)
 * - Failure classification (never retries permanent errors)
 * - Exponential backoff with bounded retries
 * - Controlled failover to next eligible adapter
 */
export async function executeWithProviderFailover(
  opts: ProviderGenerateOptions & {
    adapters?: AiProviderAdapter[];
    maxRetriesPerAdapter?: number;
    baseBackoffMs?: number;
  }
): Promise<{
  result: ProviderCallResult | null;
  retryCount: number;
  lastErrorCategory?: ProviderFailureCategory;
  lastErrorMessage?: string;
  attemptedProviders: string[];
}> {
  const adapters = opts.adapters?.length ? opts.adapters : [createDefaultProductionAdapter()];
  const maxRetries = opts.maxRetriesPerAdapter ?? 1;
  const baseBackoffMs = opts.baseBackoffMs ?? 300;
  let totalRetries = 0;
  let lastErrorCategory: ProviderFailureCategory | undefined;
  let lastErrorMessage: string | undefined;
  const attemptedProviders: string[] = [];

  for (const adapter of adapters) {
    if (adapter.isAvailable && !adapter.isAvailable()) continue;
    if (opts.requireJson && !adapter.supportsJsonMode) continue;
    if (opts.requireBilingual && !adapter.supportsBilingual) continue;

    const adapterMaxRetries = adapter.maxRetries ?? maxRetries;
    attemptedProviders.push(`${adapter.name}:${adapter.model}`);

    for (let attempt = 0; attempt <= adapterMaxRetries; attempt++) {
      try {
        const res = await Promise.race([
          adapter.generate(opts),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Provider request timed out")), opts.timeoutMs)
          ),
        ]);
        if (!res.text || !res.text.trim()) {
          throw new Error("Empty response from AI provider");
        }
        return {
          result: { ...res, retryCount: totalRetries },
          retryCount: totalRetries,
          attemptedProviders,
        };
      } catch (err) {
        const classified = classifyProviderError(err);
        lastErrorCategory = classified.category;
        lastErrorMessage = classified.message;

        // Permanent errors: never retry the same adapter
        if (!classified.retryable) {
          if (!classified.shouldFailover) {
            return {
              result: null,
              retryCount: totalRetries,
              lastErrorCategory,
              lastErrorMessage,
              attemptedProviders,
            };
          }
          break; // move to next adapter immediately
        }

        if (attempt < adapterMaxRetries) {
          totalRetries += 1;
          const backoff = baseBackoffMs * Math.pow(2, attempt);
          await sleep(backoff);
        }
      }
    }
  }

  return {
    result: null,
    retryCount: totalRetries,
    lastErrorCategory,
    lastErrorMessage,
    attemptedProviders,
  };
}
