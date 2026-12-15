export interface BilingualObservabilityStats {
  totalEvaluated: number;
  bilingualValid: number;
  missingTextEn: number;
  missingTextHi: number;
  missingOptionsEn: number;
  missingOptionsHi: number;
  repairAttempted: number;
  repairSucceeded: number;
}

class BilingualMetricsTracker {
  private stats: BilingualObservabilityStats = {
    totalEvaluated: 0,
    bilingualValid: 0,
    missingTextEn: 0,
    missingTextHi: 0,
    missingOptionsEn: 0,
    missingOptionsHi: 0,
    repairAttempted: 0,
    repairSucceeded: 0,
  };

  public recordEvaluation(missingFields: string[]): void {
    this.stats.totalEvaluated += 1;
    if (missingFields.length === 0) {
      this.stats.bilingualValid += 1;
      return;
    }
    if (missingFields.includes("textEn") || missingFields.includes("assertionEn")) {
      this.stats.missingTextEn += 1;
    }
    if (missingFields.includes("textHi") || missingFields.includes("assertionHi")) {
      this.stats.missingTextHi += 1;
    }
    if (missingFields.includes("optionsEn")) this.stats.missingOptionsEn += 1;
    if (missingFields.includes("optionsHi")) this.stats.missingOptionsHi += 1;
  }

  public recordRepairAttempt(succeeded: boolean): void {
    this.stats.repairAttempted += 1;
    if (succeeded) this.stats.repairSucceeded += 1;
  }

  public getSummary() {
    const total = this.stats.totalEvaluated || 1;
    const repairs = this.stats.repairAttempted || 1;
    return {
      ...this.stats,
      bilingualSuccessRatePct: Math.round((this.stats.bilingualValid / total) * 100),
      englishMissingRatePct: Math.round((this.stats.missingTextEn / total) * 100),
      hindiMissingRatePct: Math.round((this.stats.missingTextHi / total) * 100),
      repairSuccessRatePct:
        this.stats.repairAttempted > 0
          ? Math.round((this.stats.repairSucceeded / repairs) * 100)
          : null,
    };
  }

  public resetForTests(): void {
    this.stats = {
      totalEvaluated: 0,
      bilingualValid: 0,
      missingTextEn: 0,
      missingTextHi: 0,
      missingOptionsEn: 0,
      missingOptionsHi: 0,
      repairAttempted: 0,
      repairSucceeded: 0,
    };
  }
}

export const bilingualMetrics = new BilingualMetricsTracker();
