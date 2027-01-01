/**
 * Pure campaign-cost math — no "server-only" — so it can be unit-tested.
 * connection-info.ts#estimateCampaignCost uses this with the admin-editable rate.
 */
export interface CostBreakdown {
  count: number;
  ratePaise: number;
  basePaise: number;
  gstPercent: number;
  gstPaise: number;
  totalPaise: number;
  totalRupees: number;
}

export function computeCost(count: number, ratePaise: number, gstPercent: number): CostBreakdown {
  const safeCount = Math.max(0, Math.round(count));
  const basePaise = safeCount * ratePaise;
  const pct = gstPercent ?? 18;
  const gstPaise = Math.round((basePaise * pct) / 100);
  const totalPaise = basePaise + gstPaise;
  return {
    count: safeCount,
    ratePaise,
    basePaise,
    gstPercent: pct,
    gstPaise,
    totalPaise,
    totalRupees: totalPaise / 100,
  };
}
