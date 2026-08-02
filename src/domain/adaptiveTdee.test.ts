import { describe, expect, it } from "vitest";
import { estimateAdaptiveTdee } from "./adaptiveTdee";
import type { RecommendationMetrics } from "./recommendations";

const metrics: RecommendationMetrics = {
  weightEntries: 10,
  calorieDays: 12,
  waistEntries: 4,
  observationSpanDays: 14,
  averageCalories: 2_850,
  averageWeightKg: 80,
  calorieMeanAbsoluteErrorPct: 5,
  weeklyWeightChangePct: 0.175,
  weeklyWeightChangeKg: 0.14,
  weeklyWaistChangeCm: 0.1,
  performancePercent: null,
  repeatedExerciseDecline: false,
  averageSleep: null,
  averageReadiness: null,
  averageTrainingQuality: null
};

describe("estimateAdaptiveTdee", () => {
  it("derives expenditure from energy intake and observed storage", () => {
    expect(estimateAdaptiveTdee(metrics, { level: "high", score: 100, messages: [] }))
      .toEqual({
        kcal: 2_700,
        lowKcal: 2_550,
        highKcal: 2_850,
        observedKcal: 2_700,
        confidence: "high",
        method: "energy_balance_rolling"
      });
  });

  it("smooths the new observation against the last accepted estimate", () => {
    expect(estimateAdaptiveTdee(
      metrics,
      { level: "medium", score: 80, messages: [] },
      2_800
    )).toMatchObject({ kcal: 2_770, lowKcal: 2_520, highKcal: 3_020 });
  });

  it("does not estimate from low-quality or implausible data", () => {
    expect(estimateAdaptiveTdee(metrics, { level: "low", score: 40, messages: [] })).toBeNull();
    expect(estimateAdaptiveTdee({ ...metrics, averageCalories: 10_000 }, { level: "high", score: 100, messages: [] })).toBeNull();
  });
});
