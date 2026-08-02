import {
  RECOMMENDATION_CONFIG,
  type DataQualityLevel
} from "./recommendationConfig";
import type { Confidence, RecommendationStatus } from "./types";

export interface RecommendationMetrics {
  weightEntries: number;
  calorieDays: number;
  waistEntries: number;
  observationSpanDays: number;
  averageCalories: number;
  averageWeightKg: number;
  calorieMeanAbsoluteErrorPct: number;
  weeklyWeightChangePct: number;
  weeklyWeightChangeKg: number;
  weeklyWaistChangeCm: number;
  performancePercent: number | null;
  repeatedExerciseDecline: boolean;
  averageSleep: number | null;
  averageReadiness: number | null;
  averageTrainingQuality: number | null;
  /** @deprecated Read compatibility for recommendations created by engine 1.x. */
  validWeightsWeek1?: number;
  /** @deprecated Read compatibility for recommendations created by engine 1.x. */
  validWeightsWeek2?: number;
  /** @deprecated Read compatibility for recommendations created by engine 1.x. */
  waistDays?: number;
  /** @deprecated Read compatibility for recommendations created by engine 1.x. */
  waistChangeCm?: number;
}

export type RecommendationAction =
  | "increase_training"
  | "increase_all"
  | "decrease_all"
  | "none";

export interface RecommendationDataQuality {
  level: DataQualityLevel;
  score: number;
  messages: string[];
}

export interface RecommendationContext {
  daysSinceTargetChange?: number;
  hasRecentWaterWeightEvent?: boolean;
}

export interface RecommendationResult {
  status: RecommendationStatus;
  action: RecommendationAction;
  calorieDeltaTraining: number;
  calorieDeltaRest: number;
  confidence: Confidence;
  reasonCodes: string[];
  missingData: string[];
  dataQuality: RecommendationDataQuality;
  isProvisional: boolean;
}

export const MIN_WEIGHT_ENTRIES = RECOMMENDATION_CONFIG.provisional.weightEntries;
export const MIN_CALORIE_ENTRIES = RECOMMENDATION_CONFIG.provisional.calorieDays;
export const MIN_WAIST_ENTRIES = RECOMMENDATION_CONFIG.provisional.waistEntries;
export const MAX_CALORIE_ERROR_PCT =
  RECOMMENDATION_CONFIG.maxCalorieMeanAbsoluteErrorPct;
/** @deprecated Kept for callers compiled against engine 1.x. */
export const MIN_WEIGHT_ENTRIES_PER_PERIOD = 3;

const WEIGHT_MESSAGE = `Zapíš aspoň ${MIN_WEIGHT_ENTRIES} vážení.`;
const CALORIE_DAYS_MESSAGE = `Zapíš kalórie aspoň za ${MIN_CALORIE_ENTRIES} dní.`;
const WAIST_DAYS_MESSAGE = `Zapíš aspoň ${MIN_WAIST_ENTRIES} merania pásu.`;
const SPAN_MESSAGE = `Záznamy musia pokrývať aspoň ${RECOMMENDATION_CONFIG.provisional.observationSpanDays} dní.`;
const CALORIE_ADHERENCE_MESSAGE =
  "Priemerná odchýlka od kalorického cieľa je vyššia než 10 %. Najprv stabilizuj príjem.";
const INVALID_METRICS_MESSAGE =
  "Vstupné metriky obsahujú neplatné alebo protichodné hodnoty.";
const WEIGHT_CHANGE_EPSILON = 1e-9;

function result(
  status: RecommendationStatus,
  action: RecommendationAction,
  calorieDeltaTraining: number,
  calorieDeltaRest: number,
  confidence: Confidence,
  reasonCodes: string[],
  dataQuality: RecommendationDataQuality,
  missingData: string[] = []
): RecommendationResult {
  return {
    status,
    action,
    calorieDeltaTraining,
    calorieDeltaRest,
    confidence,
    reasonCodes,
    missingData,
    dataQuality,
    isProvisional: dataQuality.level !== "high"
  };
}

function qualityRatio(value: number, target: number) {
  return Math.min(1, Math.max(0, value / target));
}

export function evaluateDataQuality(
  metrics: RecommendationMetrics
): RecommendationDataQuality {
  const missing: string[] = [];
  if (metrics.weightEntries < RECOMMENDATION_CONFIG.provisional.weightEntries) {
    missing.push(WEIGHT_MESSAGE);
  }
  if (metrics.calorieDays < RECOMMENDATION_CONFIG.provisional.calorieDays) {
    missing.push(CALORIE_DAYS_MESSAGE);
  }
  if (metrics.waistEntries < RECOMMENDATION_CONFIG.provisional.waistEntries) {
    missing.push(WAIST_DAYS_MESSAGE);
  }
  if (
    metrics.observationSpanDays <
    RECOMMENDATION_CONFIG.provisional.observationSpanDays
  ) {
    missing.push(SPAN_MESSAGE);
  }

  const adherenceScore =
    Number.isFinite(metrics.calorieMeanAbsoluteErrorPct) &&
    metrics.calorieMeanAbsoluteErrorPct <= MAX_CALORIE_ERROR_PCT
      ? 1
      : 0;
  const score = Math.round(
    ((qualityRatio(
      metrics.weightEntries,
      RECOMMENDATION_CONFIG.highQuality.weightEntries
    ) +
      qualityRatio(
        metrics.calorieDays,
        RECOMMENDATION_CONFIG.highQuality.calorieDays
      ) +
      qualityRatio(
        metrics.waistEntries,
        RECOMMENDATION_CONFIG.highQuality.waistEntries
      ) +
      qualityRatio(
        metrics.observationSpanDays,
        RECOMMENDATION_CONFIG.highQuality.observationSpanDays
      ) +
      adherenceScore) /
      5) *
      100
  );

  if (missing.length > 0) {
    return { level: "low", score, messages: missing };
  }

  const high =
    metrics.weightEntries >= RECOMMENDATION_CONFIG.highQuality.weightEntries &&
    metrics.calorieDays >= RECOMMENDATION_CONFIG.highQuality.calorieDays &&
    metrics.waistEntries >= RECOMMENDATION_CONFIG.highQuality.waistEntries &&
    metrics.observationSpanDays >=
      RECOMMENDATION_CONFIG.highQuality.observationSpanDays &&
    adherenceScore === 1;
  return {
    level: high ? "high" : "medium",
    score,
    messages: high
      ? ["Dostatok priebežných údajov pre stabilné odporúčanie."]
      : ["Odporúčanie je použiteľné, ale zatiaľ predbežné."]
  };
}

function hasInvalidMetrics(metrics: RecommendationMetrics): boolean {
  const counts = [
    metrics.weightEntries,
    metrics.calorieDays,
    metrics.waistEntries,
    metrics.observationSpanDays
  ];
  if (
    counts.some(
      (value) => !Number.isFinite(value) || !Number.isInteger(value) || value < 0
    )
  ) {
    return true;
  }

  const optionalValues = [
    metrics.performancePercent,
    metrics.averageSleep,
    metrics.averageReadiness,
    metrics.averageTrainingQuality
  ];
  if (
    optionalValues.some(
      (value) => value !== null && !Number.isFinite(value)
    )
  ) {
    return true;
  }

  const subjectives = [
    metrics.averageSleep,
    metrics.averageReadiness,
    metrics.averageTrainingQuality
  ];
  if (
    subjectives.some(
      (value) => value !== null && (value < 1 || value > 10)
    )
  ) {
    return true;
  }

  const percentageIsNonZero =
    Math.abs(metrics.weeklyWeightChangePct) > WEIGHT_CHANGE_EPSILON;
  const kilogramsAreNonZero =
    Math.abs(metrics.weeklyWeightChangeKg) > WEIGHT_CHANGE_EPSILON;
  return (
    percentageIsNonZero !== kilogramsAreNonZero ||
    (percentageIsNonZero &&
      Math.sign(metrics.weeklyWeightChangePct) !==
        Math.sign(metrics.weeklyWeightChangeKg))
  );
}

function recommendationConfidence(
  metrics: RecommendationMetrics,
  quality: RecommendationDataQuality
): Confidence {
  if (quality.level === "low") return "low";
  const poorRecovery = [
    metrics.averageSleep,
    metrics.averageReadiness,
    metrics.averageTrainingQuality
  ].some((value) => value !== null && value <= 4);
  return quality.level === "high" && !poorRecovery ? "high" : "medium";
}

export function evaluateRecommendation(
  metrics: RecommendationMetrics,
  context: RecommendationContext = {}
): RecommendationResult {
  const invalidQuality: RecommendationDataQuality = {
    level: "low",
    score: 0,
    messages: [INVALID_METRICS_MESSAGE]
  };
  if (hasInvalidMetrics(metrics)) {
    return result(
      "insufficient",
      "none",
      0,
      0,
      "low",
      ["INVALID_METRICS"],
      invalidQuality,
      [INVALID_METRICS_MESSAGE]
    );
  }

  const quality = evaluateDataQuality(metrics);
  if (quality.level === "low") {
    return result(
      "insufficient",
      "none",
      0,
      0,
      "low",
      ["MORE_DATA_NEEDED"],
      quality,
      quality.messages
    );
  }

  const continuousValues = [
    metrics.averageCalories,
    metrics.averageWeightKg,
    metrics.calorieMeanAbsoluteErrorPct,
    metrics.weeklyWeightChangePct,
    metrics.weeklyWeightChangeKg,
    metrics.weeklyWaistChangeCm
  ];
  if (continuousValues.some((value) => !Number.isFinite(value))) {
    return result(
      "insufficient",
      "none",
      0,
      0,
      "low",
      ["INVALID_METRICS"],
      invalidQuality,
      [INVALID_METRICS_MESSAGE]
    );
  }
  if (
    metrics.averageCalories <= 0 ||
    metrics.averageWeightKg <= 0 ||
    metrics.calorieMeanAbsoluteErrorPct < 0
  ) {
    return result(
      "insufficient",
      "none",
      0,
      0,
      "low",
      ["INVALID_METRICS"],
      invalidQuality,
      [INVALID_METRICS_MESSAGE]
    );
  }

  const confidence = recommendationConfidence(metrics, quality);
  if (metrics.calorieMeanAbsoluteErrorPct > MAX_CALORIE_ERROR_PCT) {
    return result(
      "hold",
      "none",
      0,
      0,
      confidence,
      ["LOW_CALORIE_ADHERENCE"],
      quality,
      [CALORIE_ADHERENCE_MESSAGE]
    );
  }

  if (context.hasRecentWaterWeightEvent) {
    return result(
      "hold",
      "none",
      0,
      0,
      confidence,
      ["RECENT_WATER_WEIGHT_EVENT"],
      quality
    );
  }
  if (
    context.daysSinceTargetChange !== undefined &&
    context.daysSinceTargetChange < RECOMMENDATION_CONFIG.adjustmentCooldownDays
  ) {
    return result(
      "hold",
      "none",
      0,
      0,
      confidence,
      ["RECENT_TARGET_CHANGE"],
      quality
    );
  }

  if (
    metrics.weeklyWeightChangePct >
      RECOMMENDATION_CONFIG.warningGainMaxPctPerWeek ||
    metrics.weeklyWaistChangeCm >= RECOMMENDATION_CONFIG.waistWarningCmPerWeek
  ) {
    return result(
      "pending",
      "decrease_all",
      -RECOMMENDATION_CONFIG.calorieDecreaseKcal,
      -RECOMMENDATION_CONFIG.calorieDecreaseKcal,
      confidence,
      [
        ...(metrics.weeklyWeightChangePct >
        RECOMMENDATION_CONFIG.warningGainMaxPctPerWeek
          ? ["FAST_WEIGHT_GAIN"]
          : []),
        ...(metrics.weeklyWaistChangeCm >=
        RECOMMENDATION_CONFIG.waistWarningCmPerWeek
          ? ["WAIST_GROWTH"]
          : [])
      ],
      quality
    );
  }

  if (
    metrics.weeklyWeightChangePct <
    RECOMMENDATION_CONFIG.targetGainMinPctPerWeek
  ) {
    return result(
      "pending",
      "increase_all",
      RECOMMENDATION_CONFIG.calorieIncreaseKcal,
      RECOMMENDATION_CONFIG.calorieIncreaseKcal,
      confidence,
      ["BELOW_TARGET_GAIN"],
      quality
    );
  }

  if (
    metrics.weeklyWeightChangePct <=
    RECOMMENDATION_CONFIG.targetGainMaxPctPerWeek
  ) {
    return result(
      "hold",
      "none",
      0,
      0,
      confidence,
      ["ON_TARGET"],
      quality
    );
  }

  return result(
    "hold",
    "none",
    0,
    0,
    confidence,
    ["MONITOR_UPPER_RANGE"],
    quality
  );
}
