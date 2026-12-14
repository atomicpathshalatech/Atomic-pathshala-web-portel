export type AiProviderName = "GEMINI" | "GROQ" | "OPENAI" | "ANTHROPIC" | "XAI_GROK";

export type NormalizedProviderStatus =
  | "HEALTHY"
  | "RATE_LIMITED"
  | "QUOTA_EXHAUSTED"
  | "BILLING_RESTRICTED"
  | "AUTH_FAILED"
  | "PERMISSION_DENIED"
  | "MODEL_UNAVAILABLE"
  | "CONFIGURATION_ERROR"
  | "NETWORK_ERROR"
  | "PROVIDER_OUTAGE"
  | "TEMPORARY_FAILURE"
  | "COOLDOWN"
  | "DISABLED";

export interface ClassifiedProviderError {
  status: NormalizedProviderStatus;
  httpStatus?: number;
  providerCode?: string;
  retryable: boolean;
  keyScoped: boolean; // false for model 404 or transient 503 overload
  cooldownMs: number;
  retryAfterMs?: number;
  message: string;
}

export interface KeyHealthRecord {
  provider: AiProviderName;
  fingerprint: string;
  status: NormalizedProviderStatus;
  lastHttpStatus?: number;
  lastProviderCode?: string;
  lastErrorCategory?: NormalizedProviderStatus;
  lastErrorMessage?: string;
  lastSuccessAt?: number;
  lastFailureAt?: number;
  cooldownUntil?: number;
  lastModel?: string;
  lastLatencyMs?: number;
  successCount: number;
  failureCount: number;
}

export function maskApiKey(key: string): string {
  const t = (key || "").trim();
  if (!t) return "MISSING";
  if (t.length <= 10) return "****";
  return `${t.slice(0, 6)}...${t.slice(-4)}`;
}

export function parseProviderKeyList(raw?: string | null): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((k) => k.trim().replace(/^["']|["']$/g, ""))
        .filter((k) => k.length >= 10 && !k.includes("your_") && !k.includes("placeholder"))
    )
  );
}

export function parseRetryAfterMs(
  headers?: { get?(name: string): string | null } | Record<string, string | undefined> | null,
  errorMessage?: string
): number | undefined {
  const getHeader = (name: string): string | null | undefined => {
    if (!headers) return undefined;
    if (typeof (headers as any).get === "function") {
      return (headers as any).get(name) ?? (headers as any).get(name.toLowerCase());
    }
    const rec = headers as Record<string, string | undefined>;
    return rec[name] ?? rec[name.toLowerCase()];
  };

  const ra = getHeader("retry-after") || getHeader("x-ratelimit-reset-requests");
  if (ra) {
    const secs = Number(ra);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(secs * 1000, 15 * 60 * 1000);
    }
    const msMatch = ra.match(/(\d+(?:\.\d+)?)ms/i);
    if (msMatch) return Math.min(Number(msMatch[1]), 15 * 60 * 1000);
    const sMatch = ra.match(/(\d+(?:\.\d+)?)s/i);
    if (sMatch) return Math.min(Number(sMatch[1]) * 1000, 15 * 60 * 1000);
  }

  if (errorMessage) {
    const m = errorMessage.match(/retry(?:delay| in| after)?["':\s]+(\d+(?:\.\d+)?)\s*s/i);
    if (m) return Math.min(Number(m[1]) * 1000, 15 * 60 * 1000);
  }
  return undefined;
}

/**
 * Classifies provider HTTP/SDK errors without conflating temporary rate limits,
 * model unavailability, or network outages with permanent billing exhaustion.
 */
export function classifyProviderFailure(opts: {
  provider: AiProviderName;
  error: unknown;
  httpStatus?: number;
  headers?: { get?(name: string): string | null } | Record<string, string | undefined> | null;
}): ClassifiedProviderError {
  const errObj = opts.error as {
    status?: number;
    code?: string;
    type?: string;
    message?: string;
    headers?: any;
  } | null;

  const rawMsg =
    opts.error instanceof Error
      ? opts.error.message
      : typeof opts.error === "string"
        ? opts.error
        : String(errObj?.message || opts.error);
  const lower = rawMsg.toLowerCase();
  const status = opts.httpStatus ?? errObj?.status;
  const code = errObj?.code || errObj?.type;
  const retryAfterMs = parseRetryAfterMs(opts.headers ?? errObj?.headers, rawMsg);

  // 1. Billing / prepayment depletion (402 or explicit OpenAI insufficient_quota)
  if (
    status === 402 ||
    lower.includes("prepayment credits are depleted") ||
    lower.includes("insufficient_quota") ||
    lower.includes("exceeded your current quota") ||
    lower.includes("billing hard limit") ||
    lower.includes("credit balance is too low")
  ) {
    return {
      status:
        status === 402 ||
        lower.includes("prepayment") ||
        lower.includes("billing hard limit") ||
        lower.includes("credit balance is too low")
          ? "BILLING_RESTRICTED"
          : "QUOTA_EXHAUSTED",
      httpStatus: status ?? 402,
      providerCode: code || "insufficient_quota",
      retryable: false,
      keyScoped: true,
      cooldownMs: 30 * 60 * 1000, // 30m — recoverable if user tops up credits
      message: rawMsg.slice(0, 300),
    };
  }

  // 2. Authentication / invalid key (401)
  if (
    status === 401 ||
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid") ||
    lower.includes("invalid_api_key") ||
    lower.includes("incorrect api key") ||
    lower.includes("unauthorized")
  ) {
    return {
      status: "AUTH_FAILED",
      httpStatus: status ?? 401,
      providerCode: code || "invalid_api_key",
      retryable: false,
      keyScoped: true,
      cooldownMs: 60 * 60 * 1000,
      message: rawMsg.slice(0, 300),
    };
  }

  // 3. Permission / project restriction (403)
  if (
    status === 403 ||
    lower.includes("permission_denied") ||
    lower.includes("denied access") ||
    lower.includes("does not have access")
  ) {
    return {
      status: "PERMISSION_DENIED",
      httpStatus: status ?? 403,
      providerCode: code || "permission_denied",
      retryable: false,
      keyScoped: true,
      cooldownMs: 30 * 60 * 1000,
      message: rawMsg.slice(0, 300),
    };
  }

  // 4. Model unavailable / deprecated (404) — NOT a key exhaustion!
  if (
    status === 404 ||
    lower.includes("model_not_found") ||
    lower.includes("no longer available") ||
    (lower.includes("model") && lower.includes("not found"))
  ) {
    return {
      status: "MODEL_UNAVAILABLE",
      httpStatus: status ?? 404,
      providerCode: code || "model_not_found",
      retryable: true,
      keyScoped: false,
      cooldownMs: 0,
      message: rawMsg.slice(0, 300),
    };
  }

  // 5. Temporary rate limit (429 RPM/TPM/RPD) — short recoverable cooldown, NEVER permanent exhaustion
  if (
    status === 429 ||
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("rate_limit") ||
    lower.includes("too many requests") ||
    lower.includes("resource_exhausted") ||
    lower.includes("resourceexhausted")
  ) {
    const cooldownMs = retryAfterMs ?? 60_000;
    return {
      status: "RATE_LIMITED",
      httpStatus: status ?? 429,
      providerCode: code || "rate_limit_exceeded",
      retryable: true,
      keyScoped: true,
      cooldownMs: Math.max(10_000, Math.min(cooldownMs, 15 * 60 * 1000)),
      retryAfterMs,
      message: rawMsg.slice(0, 300),
    };
  }

  // 6. Provider outage / overload (500 / 502 / 503) — NOT key exhaustion
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("service unavailable")
  ) {
    return {
      status: "PROVIDER_OUTAGE",
      httpStatus: status ?? 503,
      providerCode: code || "provider_outage",
      retryable: true,
      keyScoped: false,
      cooldownMs: 30_000,
      message: rawMsg.slice(0, 300),
    };
  }

  // 7. Network / timeout errors
  if (
    lower.includes("timeout") ||
    lower.includes("etimedout") ||
    lower.includes("econnreset") ||
    lower.includes("fetch failed") ||
    lower.includes("aborted")
  ) {
    return {
      status: "NETWORK_ERROR",
      httpStatus: status,
      providerCode: code || "network_timeout",
      retryable: true,
      keyScoped: false,
      cooldownMs: 15_000,
      message: rawMsg.slice(0, 300),
    };
  }

  return {
    status: "TEMPORARY_FAILURE",
    httpStatus: status,
    providerCode: code,
    retryable: true,
    keyScoped: false,
    cooldownMs: 15_000,
    message: rawMsg.slice(0, 300),
  };
}

class ProviderKeyHealthManager {
  private records = new Map<string, KeyHealthRecord>();

  private keyFor(provider: AiProviderName, apiKey: string): string {
    return `${provider}:${maskApiKey(apiKey)}`;
  }

  public recordSuccess(
    provider: AiProviderName,
    apiKey: string,
    meta?: { model?: string; latencyMs?: number }
  ): void {
    const k = this.keyFor(provider, apiKey);
    const existing = this.records.get(k);
    const now = Date.now();
    this.records.set(k, {
      provider,
      fingerprint: maskApiKey(apiKey),
      status: "HEALTHY",
      lastHttpStatus: 200,
      lastSuccessAt: now,
      lastFailureAt: existing?.lastFailureAt,
      lastErrorCategory: existing?.lastErrorCategory,
      lastErrorMessage: undefined,
      cooldownUntil: undefined,
      lastModel: meta?.model ?? existing?.lastModel,
      lastLatencyMs: meta?.latencyMs ?? existing?.lastLatencyMs,
      successCount: (existing?.successCount ?? 0) + 1,
      failureCount: existing?.failureCount ?? 0,
    });
  }

  public recordFailure(
    provider: AiProviderName,
    apiKey: string,
    classified: ClassifiedProviderError,
    meta?: { model?: string; latencyMs?: number }
  ): void {
    const k = this.keyFor(provider, apiKey);
    const existing = this.records.get(k);
    const now = Date.now();
    const cooldownUntil =
      classified.keyScoped && classified.cooldownMs > 0
        ? now + classified.cooldownMs
        : existing?.cooldownUntil;

    this.records.set(k, {
      provider,
      fingerprint: maskApiKey(apiKey),
      status: classified.keyScoped ? classified.status : existing?.status ?? "HEALTHY",
      lastHttpStatus: classified.httpStatus,
      lastProviderCode: classified.providerCode,
      lastErrorCategory: classified.status,
      lastErrorMessage: classified.message,
      lastSuccessAt: existing?.lastSuccessAt,
      lastFailureAt: now,
      cooldownUntil,
      lastModel: meta?.model ?? existing?.lastModel,
      lastLatencyMs: meta?.latencyMs ?? existing?.lastLatencyMs,
      successCount: existing?.successCount ?? 0,
      failureCount: (existing?.failureCount ?? 0) + 1,
    });
  }

  /**
   * Returns keys eligible right now (auto-recovering any key whose cooldown
   * window has expired). If all keys are cooling down, returns [] unless
   * `allowFallbackWhenAllCooling` is true (in which case sorted by earliest cooldown).
   */
  public selectEligibleKeys(
    provider: AiProviderName,
    keys: string[],
    allowFallbackWhenAllCooling = false
  ): string[] {
    const now = Date.now();
    const healthy: string[] = [];
    const cooling: Array<{ key: string; until: number }> = [];

    for (const apiKey of keys) {
      const rec = this.records.get(this.keyFor(provider, apiKey));
      if (!rec || !rec.cooldownUntil || rec.cooldownUntil <= now) {
        // Auto-recover expired temporary cooldowns
        if (rec && rec.cooldownUntil && rec.cooldownUntil <= now) {
          rec.status = "HEALTHY";
          rec.cooldownUntil = undefined;
        }
        healthy.push(apiKey);
      } else {
        cooling.push({ key: apiKey, until: rec.cooldownUntil });
      }
    }

    if (healthy.length > 0) return healthy;
    if (!allowFallbackWhenAllCooling) return [];
    return cooling.sort((a, b) => a.until - b.until).map((c) => c.key);
  }

  public getSnapshot(): KeyHealthRecord[] {
    const now = Date.now();
    return Array.from(this.records.values()).map((r) => {
      if (r.cooldownUntil && r.cooldownUntil <= now && r.status !== "HEALTHY") {
        return { ...r, status: "HEALTHY", cooldownUntil: undefined };
      }
      return { ...r };
    });
  }

  public resetForTests(): void {
    this.records.clear();
  }
}

export const providerKeyHealth = new ProviderKeyHealthManager();
