import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { readGeminiKeys } from "@/lib/ai/gemini-models";
import { bilingualMetrics } from "@/lib/ai-chat/practice-engine/bilingual-metrics";
import { getTopicGenerationDiagnostics } from "@/lib/ai-chat/practice-engine/diagnostics";
import {
  classifyProviderFailure,
  maskApiKey,
  parseProviderKeyList,
  providerKeyHealth,
  type AiProviderName,
} from "@/lib/ai/provider-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function getConfiguredKeysByProvider(): Record<AiProviderName, string[]> {
  const gemini = Array.from(
    new Set([
      ...readGeminiKeys(),
      ...parseProviderKeyList(process.env.GEMINI_FREE_KEYS),
      ...parseProviderKeyList(process.env.GEMINI_PAID_KEYS),
    ])
  );
  const groq = parseProviderKeyList(
    [process.env.GROQ_API_KEYS, process.env.GROQ_API_KEY, process.env.GROQ_KEY].filter(Boolean).join(",")
  );
  const openai = parseProviderKeyList(
    [process.env.OPENAI_API_KEYS, process.env.OPENAI_API_KEY, process.env.OPEN_AI_API_KEY].filter(Boolean).join(",")
  );
  const anthropic = parseProviderKeyList(
    [process.env.ANTHROPIC_API_KEYS, process.env.ANTHROPIC_API_KEY].filter(Boolean).join(",")
  );
  const xai = parseProviderKeyList(
    [process.env.XAI_API_KEY, process.env.GROK_API_KEY].filter(Boolean).join(",")
  );
  return { GEMINI: gemini, GROQ: groq, OPENAI: openai, ANTHROPIC: anthropic, XAI_GROK: xai };
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_PROVIDER_MANAGE);

    const sp = request.nextUrl.searchParams;
    const topicGenerationDiagnostics = await getTopicGenerationDiagnostics({
      date: sp.get("date") || undefined,
      subject: sp.get("subject") || undefined,
      chapter: sp.get("chapter") || undefined,
      topic: sp.get("topic") || undefined,
      provider: sp.get("provider") || undefined,
      model: sp.get("model") || undefined,
      promptVersion: sp.get("promptVersion") || undefined,
      errorCategory: sp.get("errorCategory") || undefined,
    });

    const configured = getConfiguredKeysByProvider();
    const snapshot = providerKeyHealth.getSnapshot();
    const byFp = new Map(snapshot.map((r) => [`${r.provider}:${r.fingerprint}`, r]));

    const providers = (["GEMINI", "GROQ", "OPENAI", "ANTHROPIC"] as AiProviderName[]).map((p) => {
      const keys = configured[p] || [];
      return {
        provider: p,
        configuredCount: keys.length,
        keys: keys.map((k) => {
          const fp = maskApiKey(k);
          const rec = byFp.get(`${p}:${fp}`);
          return (
            rec ?? {
              provider: p,
              fingerprint: fp,
              status: "HEALTHY" as const,
              successCount: 0,
              failureCount: 0,
            }
          );
        }),
      };
    });

    return apiSuccess({
      providers,
      bilingualObservability: bilingualMetrics.getSummary(),
      topicGenerationDiagnostics,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

async function probeSingleKey(provider: AiProviderName, apiKey: string) {
  const fp = maskApiKey(apiKey);
  const t0 = Date.now();
  try {
    if (provider === "GEMINI") {
      const model = "gemini-3-flash-preview";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "Reply OK" }] }],
            generationConfig: { maxOutputTokens: 2 },
          }),
        }
      );
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        providerKeyHealth.recordSuccess("GEMINI", apiKey, { model, latencyMs });
        return { provider, fingerprint: fp, status: "HEALTHY", httpStatus: res.status, model, latencyMs };
      }
      const bodyText = await res.text();
      const classified = classifyProviderFailure({
        provider: "GEMINI",
        error: bodyText,
        httpStatus: res.status,
        headers: res.headers,
      });
      providerKeyHealth.recordFailure("GEMINI", apiKey, classified, { model, latencyMs });
      return {
        provider,
        fingerprint: fp,
        status: classified.status,
        httpStatus: res.status,
        providerCode: classified.providerCode,
        model,
        latencyMs,
        message: classified.message,
      };
    }

    if (provider === "OPENAI" || provider === "GROQ") {
      const isGroq = provider === "GROQ";
      const url = isGroq
        ? `${process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1"}/chat/completions`
        : "https://api.openai.com/v1/chat/completions";
      const model = isGroq
        ? process.env.GROQ_QUIZ_MODEL || "llama-3.1-8b-instant"
        : process.env.OPENAI_QUIZ_MODEL || "gpt-4o-mini";

      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply OK" }],
          max_tokens: 2,
        }),
      });
      const latencyMs = Date.now() - t0;
      const rateLimits = {
        reqLimit: res.headers.get("x-ratelimit-limit-requests"),
        reqRemaining: res.headers.get("x-ratelimit-remaining-requests"),
        tokLimit: res.headers.get("x-ratelimit-limit-tokens"),
        tokRemaining: res.headers.get("x-ratelimit-remaining-tokens"),
        retryAfter: res.headers.get("retry-after"),
      };
      if (res.ok) {
        providerKeyHealth.recordSuccess(provider, apiKey, { model, latencyMs });
        return { provider, fingerprint: fp, status: "HEALTHY", httpStatus: res.status, model, latencyMs, rateLimits };
      }
      const bodyText = await res.text();
      const classified = classifyProviderFailure({
        provider,
        error: bodyText,
        httpStatus: res.status,
        headers: res.headers,
      });
      providerKeyHealth.recordFailure(provider, apiKey, classified, { model, latencyMs });
      return {
        provider,
        fingerprint: fp,
        status: classified.status,
        httpStatus: res.status,
        providerCode: classified.providerCode,
        model,
        latencyMs,
        rateLimits,
        message: classified.message,
      };
    }

    if (provider === "ANTHROPIC") {
      const model = process.env.ANTHROPIC_QUIZ_MODEL || "claude-3-5-haiku-latest";
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: 2,
          messages: [{ role: "user", content: "Reply OK" }],
        }),
      });
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        providerKeyHealth.recordSuccess("ANTHROPIC", apiKey, { model, latencyMs });
        return { provider, fingerprint: fp, status: "HEALTHY", httpStatus: res.status, model, latencyMs };
      }
      const bodyText = await res.text();
      const classified = classifyProviderFailure({
        provider: "ANTHROPIC",
        error: bodyText,
        httpStatus: res.status,
        headers: res.headers,
      });
      providerKeyHealth.recordFailure("ANTHROPIC", apiKey, classified, { model, latencyMs });
      return {
        provider,
        fingerprint: fp,
        status: classified.status,
        httpStatus: res.status,
        providerCode: classified.providerCode,
        model,
        latencyMs,
        message: classified.message,
      };
    }

    return { provider, fingerprint: fp, status: "CONFIGURATION_ERROR", message: "Unsupported provider" };
  } catch (err) {
    const classified = classifyProviderFailure({ provider, error: err });
    return {
      provider,
      fingerprint: fp,
      status: classified.status,
      latencyMs: Date.now() - t0,
      message: classified.message,
    };
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_PROVIDER_MANAGE);

    const body = await request.json().catch(() => ({}));
    const targetProvider = body?.provider as AiProviderName | undefined;
    const configured = getConfiguredKeysByProvider();
    const providersToTest: AiProviderName[] = targetProvider
      ? [targetProvider]
      : ["GEMINI", "GROQ", "OPENAI", "ANTHROPIC"];

    const results = [];
    for (const p of providersToTest) {
      const keys = configured[p] || [];
      if (keys.length === 0) {
        results.push({
          provider: p,
          fingerprint: "MISSING",
          status: "CONFIGURATION_ERROR",
          message: `No API keys configured for ${p}`,
        });
        continue;
      }
      for (const k of keys) {
        results.push(await probeSingleKey(p, k));
      }
    }

    return apiSuccess({ results, testedAt: new Date().toISOString() });
  } catch (error) {
    return handleApiError(error);
  }
}
