import { RECOMMENDATION_CONFIG } from "./recommendationConfig";
import type {
  NutritionPreferences,
  TrackerProfile,
  TrainingExperience
} from "./types";

export type RmrMethod = "measured" | "cunningham" | "mifflin_st_jeor";

export interface RmrEstimate {
  kcal: number;
  method: RmrMethod;
  confidence: "medium" | "high";
}

export interface InitialTdeeEstimate extends RmrEstimate {
  tdeeKcal: number;
  leanBulkAverageCalories: number;
  surplusPercent: number;
}

export function nutritionPreferencesFor(
  profile: TrackerProfile
): NutritionPreferences {
  return {
    phase: "lean_bulk",
    experience: profile.nutrition?.experience ?? "advanced",
    activityFactor:
      profile.nutrition?.activityFactor ??
      RECOMMENDATION_CONFIG.defaultActivityFactor,
    proteinGPerKg:
      profile.nutrition?.proteinGPerKg ??
      RECOMMENDATION_CONFIG.defaultProteinGPerKg,
    fatGPerKg:
      profile.nutrition?.fatGPerKg ?? RECOMMENDATION_CONFIG.defaultFatGPerKg,
    trainingDayPremiumKcal:
      profile.nutrition?.trainingDayPremiumKcal ??
      RECOMMENDATION_CONFIG.defaultTrainingDayPremiumKcal,
    ...(profile.nutrition?.ageYears !== undefined
      ? { ageYears: profile.nutrition.ageYears }
      : {}),
    ...(profile.nutrition?.heightCm !== undefined
      ? { heightCm: profile.nutrition.heightCm }
      : {}),
    ...(profile.nutrition?.sexForEquation !== undefined
      ? { sexForEquation: profile.nutrition.sexForEquation }
      : {}),
    ...(profile.nutrition?.bodyFatPercent !== undefined
      ? { bodyFatPercent: profile.nutrition.bodyFatPercent }
      : {}),
    ...(profile.nutrition?.measuredRmrKcal !== undefined
      ? { measuredRmrKcal: profile.nutrition.measuredRmrKcal }
      : {}),
    ...(profile.nutrition?.creatineChangeDate !== undefined
      ? { creatineChangeDate: profile.nutrition.creatineChangeDate }
      : {}),
    ...(profile.nutrition?.largeCarbChangeDate !== undefined
      ? { largeCarbChangeDate: profile.nutrition.largeCarbChangeDate }
      : {}),
    ...(profile.nutrition?.setupCompletedAtMs !== undefined
      ? { setupCompletedAtMs: profile.nutrition.setupCompletedAtMs }
      : {})
  };
}

export function estimateRmr(profile: TrackerProfile): RmrEstimate | null {
  const preferences = nutritionPreferencesFor(profile);
  if (
    preferences.measuredRmrKcal !== undefined &&
    Number.isFinite(preferences.measuredRmrKcal) &&
    preferences.measuredRmrKcal >= 800 &&
    preferences.measuredRmrKcal <= 4000
  ) {
    return {
      kcal: Math.round(preferences.measuredRmrKcal),
      method: "measured",
      confidence: "high"
    };
  }

  if (
    preferences.bodyFatPercent !== undefined &&
    Number.isFinite(preferences.bodyFatPercent) &&
    preferences.bodyFatPercent >= 3 &&
    preferences.bodyFatPercent <= 60
  ) {
    const fatFreeMassKg =
      profile.startingWeightKg * (1 - preferences.bodyFatPercent / 100);
    return {
      kcal: Math.round(500 + 22 * fatFreeMassKg),
      method: "cunningham",
      confidence: "medium"
    };
  }

  if (
    preferences.ageYears !== undefined &&
    preferences.heightCm !== undefined &&
    preferences.sexForEquation !== undefined &&
    Number.isFinite(preferences.ageYears) &&
    Number.isFinite(preferences.heightCm)
  ) {
    const sexConstant = preferences.sexForEquation === "male" ? 5 : -161;
    return {
      kcal: Math.round(
        10 * profile.startingWeightKg +
          6.25 * preferences.heightCm -
          5 * preferences.ageYears +
          sexConstant
      ),
      method: "mifflin_st_jeor",
      confidence: "medium"
    };
  }

  return null;
}

export function surplusForExperience(experience: TrainingExperience) {
  return RECOMMENDATION_CONFIG.initialSurplusPct[experience];
}

export function estimateInitialTdee(
  profile: TrackerProfile
): InitialTdeeEstimate | null {
  const rmr = estimateRmr(profile);
  if (!rmr) return null;

  const preferences = nutritionPreferencesFor(profile);
  if (
    !Number.isFinite(preferences.activityFactor) ||
    preferences.activityFactor < RECOMMENDATION_CONFIG.minimumActivityFactor ||
    preferences.activityFactor > RECOMMENDATION_CONFIG.maximumActivityFactor
  ) {
    return null;
  }

  const tdeeKcal = Math.round(rmr.kcal * preferences.activityFactor);
  const surplusPercent = surplusForExperience(preferences.experience);
  return {
    ...rmr,
    tdeeKcal,
    leanBulkAverageCalories: Math.round(
      (tdeeKcal * (1 + surplusPercent / 100)) / 25
    ) * 25,
    surplusPercent
  };
}
