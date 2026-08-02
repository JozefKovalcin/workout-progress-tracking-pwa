import { describe, expect, it } from "vitest";
import {
  evaluateDataQuality,
  evaluateRecommendation,
  type RecommendationMetrics
} from "./recommendations";

function metrics(
  overrides: Partial<RecommendationMetrics> = {}
): RecommendationMetrics {
  return {
    weightEntries: 10,
    calorieDays: 12,
    waistEntries: 4,
    observationSpanDays: 14,
    averageCalories: 2_850,
    averageWeightKg: 80,
    calorieMeanAbsoluteErrorPct: 5,
    weeklyWeightChangePct: 0.15,
    weeklyWeightChangeKg: 0.12,
    weeklyWaistChangeCm: 0.1,
    performancePercent: 1,
    repeatedExerciseDecline: false,
    averageSleep: 7,
    averageReadiness: 7,
    averageTrainingQuality: 8,
    ...overrides
  };
}

describe("recommendation data quality", () => {
  it("requires enough weights, calories, waist readings and calendar span", () => {
    const result = evaluateRecommendation(
      metrics({
        weightEntries: 5,
        calorieDays: 4,
        waistEntries: 2,
        observationSpanDays: 4
      })
    );

    expect(result.status).toBe("insufficient");
    expect(result.reasonCodes).toEqual(["MORE_DATA_NEEDED"]);
    expect(result.missingData).toHaveLength(4);
    expect(result.dataQuality.level).toBe("low");
  });

  it("marks usable but shorter observations as provisional", () => {
    const quality = evaluateDataQuality(
      metrics({
        weightEntries: 6,
        calorieDays: 5,
        waistEntries: 3,
        observationSpanDays: 5
      })
    );

    expect(quality.level).toBe("medium");
    expect(quality.score).toBeGreaterThan(0);
    expect(evaluateRecommendation(metrics({ weightEntries: 6, calorieDays: 5, waistEntries: 3, observationSpanDays: 5 })).isProvisional).toBe(true);
  });

  it("reports high quality only after the stronger thresholds", () => {
    expect(evaluateDataQuality(metrics()).level).toBe("high");
    expect(evaluateRecommendation(metrics()).confidence).toBe("high");
  });

  it("rejects invalid or contradictory metrics", () => {
    expect(evaluateRecommendation(metrics({ weightEntries: -1 })).reasonCodes).toEqual(["INVALID_METRICS"]);
    expect(evaluateRecommendation(metrics({ weeklyWeightChangePct: 0.2, weeklyWeightChangeKg: -0.2 })).reasonCodes).toEqual(["INVALID_METRICS"]);
    expect(evaluateRecommendation(metrics({ averageSleep: 11 })).reasonCodes).toEqual(["INVALID_METRICS"]);
    expect(evaluateRecommendation(metrics({ calorieMeanAbsoluteErrorPct: -1 })).reasonCodes).toEqual(["INVALID_METRICS"]);
  });

  it("holds when calorie adherence is too variable", () => {
    const result = evaluateRecommendation(
      metrics({ calorieMeanAbsoluteErrorPct: 10.01 })
    );

    expect(result.status).toBe("hold");
    expect(result.action).toBe("none");
    expect(result.reasonCodes).toEqual(["LOW_CALORIE_ADHERENCE"]);
  });
});

describe("rolling lean-bulk recommendation", () => {
  it("increases both day types when gain is below the target", () => {
    const result = evaluateRecommendation(
      metrics({ weeklyWeightChangePct: 0.04, weeklyWeightChangeKg: 0.032 })
    );

    expect(result.status).toBe("pending");
    expect(result.action).toBe("increase_all");
    expect(result.calorieDeltaTraining).toBe(100);
    expect(result.calorieDeltaRest).toBe(100);
    expect(result.reasonCodes).toEqual(["BELOW_TARGET_GAIN"]);
  });

  it.each([0.05, 0.15, 0.25])(
    "holds inside the target range at %s percent per week",
    (weeklyWeightChangePct) => {
      const result = evaluateRecommendation(
        metrics({
          weeklyWeightChangePct,
          weeklyWeightChangeKg: weeklyWeightChangePct * 0.8
        })
      );
      expect(result.status).toBe("hold");
      expect(result.reasonCodes).toEqual(["ON_TARGET"]);
    }
  );

  it("monitors the upper buffer without changing calories", () => {
    const result = evaluateRecommendation(
      metrics({ weeklyWeightChangePct: 0.3, weeklyWeightChangeKg: 0.24 })
    );
    expect(result.status).toBe("hold");
    expect(result.reasonCodes).toEqual(["MONITOR_UPPER_RANGE"]);
  });

  it.each([
    ["fast gain", { weeklyWeightChangePct: 0.41, weeklyWeightChangeKg: 0.328 }],
    ["waist growth", { weeklyWaistChangeCm: 0.5 }]
  ])("decreases both day types for %s", (_, override) => {
    const result = evaluateRecommendation(metrics(override));
    expect(result.status).toBe("pending");
    expect(result.action).toBe("decrease_all");
    expect(result.calorieDeltaTraining).toBe(-150);
    expect(result.calorieDeltaRest).toBe(-150);
  });

  it("waits after a target change", () => {
    const result = evaluateRecommendation(
      metrics({ weeklyWeightChangePct: 0, weeklyWeightChangeKg: 0 }),
      { daysSinceTargetChange: 3 }
    );
    expect(result.status).toBe("hold");
    expect(result.reasonCodes).toEqual(["RECENT_TARGET_CHANGE"]);
  });

  it("waits after a recent creatine or carbohydrate change", () => {
    const result = evaluateRecommendation(
      metrics({ weeklyWeightChangePct: 0, weeklyWeightChangeKg: 0 }),
      { hasRecentWaterWeightEvent: true }
    );
    expect(result.status).toBe("hold");
    expect(result.reasonCodes).toEqual(["RECENT_WATER_WEIGHT_EVENT"]);
  });

  it("reduces confidence when recovery scores are poor", () => {
    expect(evaluateRecommendation(metrics({ averageSleep: 4 })).confidence).toBe("medium");
  });
});
