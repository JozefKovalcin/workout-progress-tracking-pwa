export const RECOMMENDATION_ENGINE_VERSION = "2.0.0";
export const RECOMMENDATION_CONFIG_VERSION = "lean-bulk-2026-08";

export const RECOMMENDATION_CONFIG = {
  rollingWindowDays: 28,
  provisional: {
    weightEntries: 6,
    calorieDays: 5,
    waistEntries: 3,
    observationSpanDays: 5
  },
  highQuality: {
    weightEntries: 8,
    calorieDays: 10,
    waistEntries: 4,
    observationSpanDays: 10
  },
  maxCalorieMeanAbsoluteErrorPct: 10,
  targetGainMinPctPerWeek: 0.05,
  targetGainMaxPctPerWeek: 0.25,
  warningGainMaxPctPerWeek: 0.4,
  waistWarningCmPerWeek: 0.5,
  calorieIncreaseKcal: 100,
  calorieDecreaseKcal: 150,
  adjustmentCooldownDays: 7,
  waterEventCooldownDays: 7,
  storageEnergyKcalPerKg: 7700,
  adaptiveTdeeSmoothing: 0.3,
  adaptiveTdeeMinimumKcal: 1200,
  adaptiveTdeeMaximumKcal: 6000,
  adaptiveTdeeMediumRangeKcal: 250,
  adaptiveTdeeHighRangeKcal: 150,
  defaultProteinGPerKg: 1.8,
  minimumProteinGPerKg: 1.6,
  maximumProteinGPerKg: 2.2,
  defaultFatGPerKg: 0.8,
  minimumFatGPerKg: 0.6,
  maximumFatGPerKg: 1.5,
  defaultActivityFactor: 1.55,
  minimumActivityFactor: 1.2,
  maximumActivityFactor: 2.5,
  defaultTrainingDayPremiumKcal: 200,
  initialSurplusPct: {
    intermediate: 7.5,
    advanced: 5
  }
} as const;

export type DataQualityLevel = "low" | "medium" | "high";
