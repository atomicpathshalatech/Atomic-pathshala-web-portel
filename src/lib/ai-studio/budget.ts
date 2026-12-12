import "server-only";
import { GlobalRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { StudioModality, StudioProviderError } from "./types";

// GLOBAL and ROLE budgets are scoped to Content Studio spend only (usage logged
// with a CONTENT_STUDIO_* feature). USER and PROJECT budgets count every AI call
// attributed to that user/project. NOTE: spend that flows through the core
// Gemini gateway (QC, extraction, student practice) is NOT counted against
// GLOBAL/ROLE budgets — see getBudgetStatus docs.
const STUDIO_FEATURE_PREFIX = "CONTENT_STUDIO";

function isGlobalRole(value: string): value is GlobalRole {
  return (Object.values(GlobalRole) as string[]).includes(value);
}

function utcDayAndMonthStart(now: Date = new Date()): {
  startOfDay: Date;
  startOfMonth: Date;
} {
  return {
    startOfDay: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    startOfMonth: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  };
}

/**
 * Builds the AiUsageLog `where` fragment that identifies spend belonging to a
 * given budget scope. An unknown ROLE name resolves to "matches nothing" rather
 * than throwing — a misconfigured limit must never crash the AI request path.
 */
async function buildScopeWhere(limit: {
  scopeType: string;
  scopeId: string;
}): Promise<Record<string, unknown>> {
  if (limit.scopeType === "USER") {
    return { userId: limit.scopeId };
  }
  if (limit.scopeType === "PROJECT") {
    return { projectId: limit.scopeId };
  }
  if (limit.scopeType === "ROLE") {
    // User.role is a relation (roleId -> Role.name: GlobalRole), not a scalar.
    if (!isGlobalRole(limit.scopeId)) {
      return { userId: { in: [] as string[] } };
    }
    const roleUsers = await prisma.user.findMany({
      where: { role: { is: { name: limit.scopeId } } },
      select: { id: true },
    });
    return {
      userId: { in: roleUsers.map((u) => u.id) },
      feature: { startsWith: STUDIO_FEATURE_PREFIX },
    };
  }
  // GLOBAL
  return { feature: { startsWith: STUDIO_FEATURE_PREFIX } };
}

async function computeScopeSpend(
  scopeWhere: Record<string, unknown>,
  startOfDay: Date,
  startOfMonth: Date
): Promise<{ dailySpendUsd: number; monthlySpendUsd: number }> {
  const [dayAgg, monthAgg] = await Promise.all([
    prisma.aiUsageLog.aggregate({
      where: { ...scopeWhere, createdAt: { gte: startOfDay }, ok: true },
      _sum: { costUsd: true },
    }),
    prisma.aiUsageLog.aggregate({
      where: { ...scopeWhere, createdAt: { gte: startOfMonth }, ok: true },
      _sum: { costUsd: true },
    }),
  ]);
  return {
    dailySpendUsd: dayAgg._sum.costUsd ?? 0,
    monthlySpendUsd: monthAgg._sum.costUsd ?? 0,
  };
}

const USD_TO_INR = Number(process.env.AI_USD_TO_INR || 86);

export function usdToInr(usd: number): number {
  return Number((usd * USD_TO_INR).toFixed(4));
}

export interface BudgetCheckResult {
  allowed: boolean;
  reason?: string;
  dailySpendUsd: number;
  monthlySpendUsd: number;
}

/**
 * Checks GLOBAL, ROLE, USER, and PROJECT AiBudgetLimit rules before
 * dispatching an AI request. Fails open only if no limits are configured.
 */
export async function checkStudioBudget(params: {
  userId: string;
  roleName?: string;
  projectId?: string;
  estimatedCostUsd?: number;
}): Promise<BudgetCheckResult> {
  const limits = await prisma.aiBudgetLimit.findMany({
    where: {
      isActive: true,
      OR: [
        { scopeType: "GLOBAL", scopeId: "GLOBAL" },
        ...(params.roleName ? [{ scopeType: "ROLE" as const, scopeId: params.roleName }] : []),
        { scopeType: "USER", scopeId: params.userId },
        ...(params.projectId ? [{ scopeType: "PROJECT" as const, scopeId: params.projectId }] : []),
      ],
    },
  });

  if (limits.length === 0) {
    return { allowed: true, dailySpendUsd: 0, monthlySpendUsd: 0 };
  }

  const { startOfDay, startOfMonth } = utcDayAndMonthStart();
  const estimate = params.estimatedCostUsd ?? 0;
  let maxDailySpendUsd = 0;
  let maxMonthlySpendUsd = 0;

  for (const limit of limits) {
    const scopeWhere = await buildScopeWhere(limit);
    const { dailySpendUsd, monthlySpendUsd } = await computeScopeSpend(
      scopeWhere,
      startOfDay,
      startOfMonth
    );
    maxDailySpendUsd = Math.max(maxDailySpendUsd, dailySpendUsd);
    maxMonthlySpendUsd = Math.max(maxMonthlySpendUsd, monthlySpendUsd);

    if (limit.hardStop && dailySpendUsd + estimate > limit.dailyLimitUsd) {
      return {
        allowed: false,
        reason: `Daily AI budget limit ($${limit.dailyLimitUsd.toFixed(2)}) reached for ${limit.scopeType}:${limit.scopeId}.`,
        dailySpendUsd,
        monthlySpendUsd,
      };
    }

    if (limit.hardStop && monthlySpendUsd + estimate > limit.monthlyLimitUsd) {
      return {
        allowed: false,
        reason: `Monthly AI budget limit ($${limit.monthlyLimitUsd.toFixed(2)}) reached for ${limit.scopeType}:${limit.scopeId}.`,
        dailySpendUsd,
        monthlySpendUsd,
      };
    }
  }

  return { allowed: true, dailySpendUsd: maxDailySpendUsd, monthlySpendUsd: maxMonthlySpendUsd };
}

export interface BudgetScopeStatus {
  id: string;
  scopeType: string;
  scopeId: string;
  dailyLimitUsd: number;
  monthlyLimitUsd: number;
  hardStop: boolean;
  isActive: boolean;
  dailySpendUsd: number;
  monthlySpendUsd: number;
  dailyRemainingUsd: number;
  monthlyRemainingUsd: number;
  dailyUsedPct: number;
  monthlyUsedPct: number;
  dailySpendInr: number;
  monthlySpendInr: number;
}

/**
 * Live spend-vs-limit snapshot for every budget limit — powers the
 * "AI Router & Budgets" admin dashboard and the top-bar budget pill.
 *
 * Caveat: GLOBAL/ROLE figures reflect Content Studio spend only. AI spend that
 * goes through the core Gemini gateway (src/lib/ai-gateway) is logged to
 * AiUsageLog without a CONTENT_STUDIO_ prefix, so it is excluded here. Making
 * GLOBAL a truly platform-wide cap is a deliberate follow-up decision.
 */
export async function getBudgetStatus(opts?: { activeOnly?: boolean }): Promise<BudgetScopeStatus[]> {
  const limits = await prisma.aiBudgetLimit.findMany({
    where: opts?.activeOnly ? { isActive: true } : undefined,
    orderBy: [{ scopeType: "asc" }, { scopeId: "asc" }],
  });
  if (limits.length === 0) return [];

  const { startOfDay, startOfMonth } = utcDayAndMonthStart();

  return Promise.all(
    limits.map(async (limit): Promise<BudgetScopeStatus> => {
      const scopeWhere = await buildScopeWhere(limit);
      const { dailySpendUsd, monthlySpendUsd } = await computeScopeSpend(
        scopeWhere,
        startOfDay,
        startOfMonth
      );
      return {
        id: limit.id,
        scopeType: limit.scopeType,
        scopeId: limit.scopeId,
        dailyLimitUsd: limit.dailyLimitUsd,
        monthlyLimitUsd: limit.monthlyLimitUsd,
        hardStop: limit.hardStop,
        isActive: limit.isActive,
        dailySpendUsd: Number(dailySpendUsd.toFixed(4)),
        monthlySpendUsd: Number(monthlySpendUsd.toFixed(4)),
        dailyRemainingUsd: Number(Math.max(0, limit.dailyLimitUsd - dailySpendUsd).toFixed(4)),
        monthlyRemainingUsd: Number(Math.max(0, limit.monthlyLimitUsd - monthlySpendUsd).toFixed(4)),
        dailyUsedPct:
          limit.dailyLimitUsd > 0
            ? Number(((dailySpendUsd / limit.dailyLimitUsd) * 100).toFixed(1))
            : 0,
        monthlyUsedPct:
          limit.monthlyLimitUsd > 0
            ? Number(((monthlySpendUsd / limit.monthlyLimitUsd) * 100).toFixed(1))
            : 0,
        dailySpendInr: usdToInr(dailySpendUsd),
        monthlySpendInr: usdToInr(monthlySpendUsd),
      };
    })
  );
}

export async function assertStudioBudget(params: {
  userId: string;
  roleName?: string;
  projectId?: string;
  estimatedCostUsd?: number;
}): Promise<void> {
  const res = await checkStudioBudget(params);
  if (!res.allowed) {
    throw new StudioProviderError(
      res.reason || "AI budget limit exceeded",
      "BUDGET_EXCEEDED",
      "BUDGET_GUARD",
      false
    );
  }
}

export async function recordStudioUsage(entry: {
  feature: string;
  provider: string;
  model: string;
  modality: StudioModality;
  userId: string;
  projectId?: string;
  jobId?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs: number;
  costUsd: number | null;
  isFallback?: boolean;
  ok: boolean;
  error?: string;
}): Promise<void> {
  try {
    await prisma.aiUsageLog.create({
      data: {
        feature: entry.feature.startsWith("CONTENT_STUDIO")
          ? entry.feature
          : `CONTENT_STUDIO_${entry.feature}`,
        provider: entry.provider,
        model: entry.model,
        modality: entry.modality,
        userId: entry.userId,
        projectId: entry.projectId ?? null,
        jobId: entry.jobId ?? null,
        inputTokens: entry.inputTokens ?? null,
        outputTokens: entry.outputTokens ?? null,
        durationMs: entry.durationMs,
        costUsd: entry.costUsd,
        costInr: entry.costUsd !== null ? usdToInr(entry.costUsd) : null,
        isFallback: entry.isFallback ?? false,
        ok: entry.ok,
        error: entry.error ? entry.error.slice(0, 500) : null,
      },
    });
  } catch (err) {
    console.error("[ai-studio/budget] Failed to persist AiUsageLog:", err);
  }
}
