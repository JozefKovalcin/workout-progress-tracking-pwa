import { isLocalDate } from "./date";
import { RECOMMENDATION_CONFIG } from "./recommendationConfig";
import type { DailyEntry, TopSet, TrackerProfile, WorkingSet } from "./types";

function isOutsideOptionalRange(value: number | undefined, min: number, max: number): boolean {
  return value !== undefined && (!Number.isFinite(value) || value < min || value > max);
}

function isInvalidOptionalScore(value: number | undefined): boolean {
  return value !== undefined && (!Number.isFinite(value) || !Number.isInteger(value) || value < 1 || value > 10);
}

export function validateDailyEntry(entry: DailyEntry): string[] {
  const errors: string[] = [];

  if (isOutsideOptionalRange(entry.weightKg, 30, 300)) {
    errors.push("Váha musí byť medzi 30 a 300 kg.");
  }
  if (isOutsideOptionalRange(entry.waistCm, 40, 250)) {
    errors.push("Pás musí byť medzi 40 a 250 cm.");
  }
  if (isOutsideOptionalRange(entry.calories, 0, 10_000)) {
    errors.push("Kalórie musia byť medzi 0 a 10 000.");
  }
  if (isInvalidOptionalScore(entry.sleepScore)) {
    errors.push("Spánok musí byť na škále 1–10.");
  }
  if (isInvalidOptionalScore(entry.readinessScore)) {
    errors.push("Pripravenosť musí byť na škále 1–10.");
  }
  if (isInvalidOptionalScore(entry.trainingQualityScore)) {
    errors.push("Kvalita tréningu musí byť na škále 1–10.");
  }

  return errors;
}

export function validateTrackerProfile(profile: TrackerProfile): string[] {
  const errors: string[] = [];
  if (!isLocalDate(profile.startDate)) errors.push("Dátum začiatku profilu nie je platný.");
  if (!Number.isFinite(profile.startingWeightKg) || profile.startingWeightKg < 30 || profile.startingWeightKg > 300) {
    errors.push("Východisková hmotnosť musí byť medzi 30 a 300 kg.");
  }
  if (![profile.trainingCalories, profile.restCalories].every((value) => Number.isFinite(value) && value >= 1_200 && value <= 7_000)) {
    errors.push("Kalorické ciele musia byť medzi 1 200 a 7 000 kcal.");
  }
  if (![profile.proteinGrams, profile.fatGrams].every((value) => Number.isFinite(value) && value > 0)) {
    errors.push("Makro ciele musia byť kladné čísla.");
  }

  const nutrition = profile.nutrition;
  if (!nutrition) return errors;
  if (nutrition.phase !== "lean_bulk") errors.push("Podporovaná je iba fáza lean bulk.");
  if (!(["intermediate", "advanced"] as const).includes(nutrition.experience)) errors.push("Tréningová úroveň nie je platná.");
  if (nutrition.activityFactor < RECOMMENDATION_CONFIG.minimumActivityFactor || nutrition.activityFactor > RECOMMENDATION_CONFIG.maximumActivityFactor) errors.push("Faktor aktivity nie je platný.");
  if (nutrition.proteinGPerKg < RECOMMENDATION_CONFIG.minimumProteinGPerKg || nutrition.proteinGPerKg > RECOMMENDATION_CONFIG.maximumProteinGPerKg) errors.push("Bielkoviny na kilogram nie sú platné.");
  if (nutrition.fatGPerKg < RECOMMENDATION_CONFIG.minimumFatGPerKg || nutrition.fatGPerKg > RECOMMENDATION_CONFIG.maximumFatGPerKg) errors.push("Tuky na kilogram nie sú platné.");
  if (!Number.isFinite(nutrition.trainingDayPremiumKcal) || nutrition.trainingDayPremiumKcal < 0 || nutrition.trainingDayPremiumKcal > 500) errors.push("Prémia tréningového dňa nie je platná.");
  if (nutrition.ageYears !== undefined && (!Number.isInteger(nutrition.ageYears) || nutrition.ageYears < 14 || nutrition.ageYears > 100)) errors.push("Vek musí byť medzi 14 a 100 rokov.");
  if (isOutsideOptionalRange(nutrition.heightCm, 120, 230)) errors.push("Výška musí byť medzi 120 a 230 cm.");
  if (isOutsideOptionalRange(nutrition.bodyFatPercent, 3, 60)) errors.push("Telesný tuk musí byť medzi 3 a 60 %.");
  if (isOutsideOptionalRange(nutrition.measuredRmrKcal, 800, 4_000)) errors.push("Merané RMR musí byť medzi 800 a 4 000 kcal.");
  if (nutrition.creatineChangeDate !== undefined && !isLocalDate(nutrition.creatineChangeDate)) errors.push("Dátum zmeny kreatínu nie je platný.");
  if (nutrition.largeCarbChangeDate !== undefined && !isLocalDate(nutrition.largeCarbChangeDate)) errors.push("Dátum zmeny sacharidov nie je platný.");
  return errors;
}

function validateWorkingSet(set: WorkingSet, prefix = ""): string[] {
  const errors: string[] = [];

  if (!Number.isFinite(set.weightKg) || set.weightKg <= 0 || set.weightKg > 1000) {
    errors.push(`${prefix}Váha musí byť väčšia ako 0 kg.`);
  }
  if (!Number.isFinite(set.reps) || !Number.isInteger(set.reps) || set.reps < 1 || set.reps > 100) {
    errors.push(`${prefix}Opakovania musia byť 1–100.`);
  }
  if (!Number.isFinite(set.rir) || set.rir < 0 || set.rir > 10) {
    errors.push(`${prefix}RIR musí byť 0–10.`);
  }

  return errors;
}

export function validateTopSet(topSet: TopSet): string[] {
  if (topSet.sets) {
    if (topSet.sets.length !== 2) {
      return ["Zadaj presne 2 pracovné série."];
    }
    return topSet.sets.flatMap((set, index) =>
      validateWorkingSet(set, `Séria ${index + 1}: `)
    );
  }

  return validateWorkingSet(topSet);
}
