import { RECOMMENDATION_CONFIG } from "./recommendationConfig";
import type {
  RecommendationDataQuality,
  RecommendationMetrics
} from "./recommendations";

export interface AdaptiveTdeeEstimate {
  kcal: number;
  lowKcal: number;
  highKcal: number;
  observedKcal: number;
  confidence: "medium" | "high";
  method: "energy_balance_rolling";
}

function roundTo10(value: number) {
  return Math.round(value / 10) * 10;
}

export function estimateAdaptiveTdee(
  metrics: RecommendationMetrics,
  dataQuality: RecommendationDataQuality,
  previousEstimateKcal?: number
): AdaptiveTdeeEstimate | null {
  if (
    dataQuality.level === "low" ||
    !Number.isFinite(metrics.averageCalories) ||
    !Number.isFinite(metrics.weeklyWeightChangeKg)
  ) {
    return null;
  }

  const observedKcal =
    metrics.averageCalories -
    (metrics.weeklyWeightChangeKg *
      RECOMMENDATION_CONFIG.storageEnergyKcalPerKg) /
      7;
  if (
    !Number.isFinite(observedKcal) ||
    observedKcal < RECOMMENDATION_CONFIG.adaptiveTdeeMinimumKcal ||
    observedKcal > RECOMMENDATION_CONFIG.adaptiveTdeeMaximumKcal
  ) {
    return null;
  }

  const hasUsablePrevious =
    previousEstimateKcal !== undefined &&
    Number.isFinite(previousEstimateKcal) &&
    previousEstimateKcal >= RECOMMENDATION_CONFIG.adaptiveTdeeMinimumKcal &&
    previousEstimateKcal <= RECOMMENDATION_CONFIG.adaptiveTdeeMaximumKcal;
  const smoothed = hasUsablePrevious
    ? previousEstimateKcal +
      RECOMMENDATION_CONFIG.adaptiveTdeeSmoothing *
        (observedKcal - previousEstimateKcal)
    : observedKcal;
  const kcal = roundTo10(smoothed);
  const confidence = dataQuality.level === "high" ? "high" : "medium";
  const range =
    confidence === "high"
      ? RECOMMENDATION_CONFIG.adaptiveTdeeHighRangeKcal
      : RECOMMENDATION_CONFIG.adaptiveTdeeMediumRangeKcal;

  return {
    kcal,
    lowKcal: kcal - range,
    highKcal: kcal + range,
    observedKcal: roundTo10(observedKcal),
    confidence,
    method: "energy_balance_rolling"
  };
}
