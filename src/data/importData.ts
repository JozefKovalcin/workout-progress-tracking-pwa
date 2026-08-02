import { isLocalDate } from "../domain/date";
import { RECOMMENDATION_CONFIG } from "../domain/recommendationConfig";
import { evaluateDataQuality } from "../domain/recommendations";
import type { RecommendationMetrics } from "../domain/recommendations";
import type {
  DailyEntry,
  Exercise,
  MacroTargets,
  NutritionPreferences,
  TargetPeriod,
  TopSet,
  TrackerProfile,
  TrainingDayPlan,
  WorkingSet
} from "../domain/types";
import {
  validateDailyEntry,
  validateTopSet,
  validateTrackerProfile
} from "../domain/validation";
import type { StoredRecommendation, TrackerSnapshot } from "./trackerData";

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function text(value: unknown): value is string {
  return typeof value === "string";
}

function expectArray(value: unknown): Row[] {
  if (!Array.isArray(value) || !value.every(isRow)) {
    throw new Error("Importovaný JSON nemá očakávaný formát.");
  }
  return value;
}

function normalizeProfile(value: unknown): TrackerProfile | null {
  if (!isRow(value)) return null;
  if (
    !text(value.startDate) ||
    !isLocalDate(value.startDate) ||
    !finite(value.startingWeightKg) ||
    !finite(value.trainingCalories) ||
    !finite(value.restCalories) ||
    !finite(value.proteinGrams) ||
    !finite(value.fatGrams) ||
    (value.evaluationDays !== undefined && value.evaluationDays !== 14) ||
    !finite(value.targetGainMinPct) ||
    !finite(value.targetGainMaxPct)
  ) {
    throw new Error("Profil v importe nie je platný.");
  }

  let nutrition: NutritionPreferences | undefined;
  if (value.nutrition !== undefined) {
    if (!isRow(value.nutrition)) throw new Error("Nutričný profil v importe nie je platný.");
    const item = value.nutrition;
    if (
      item.phase !== "lean_bulk" ||
      !["intermediate", "advanced"].includes(String(item.experience)) ||
      !finite(item.activityFactor) ||
      !finite(item.proteinGPerKg) ||
      !finite(item.fatGPerKg) ||
      !finite(item.trainingDayPremiumKcal) ||
      [item.ageYears, item.heightCm, item.bodyFatPercent, item.measuredRmrKcal, item.setupCompletedAtMs]
        .some((field) => field !== undefined && !finite(field)) ||
      (item.sexForEquation !== undefined && !["male", "female"].includes(String(item.sexForEquation))) ||
      (item.creatineChangeDate !== undefined && (!text(item.creatineChangeDate) || !isLocalDate(item.creatineChangeDate))) ||
      (item.largeCarbChangeDate !== undefined && (!text(item.largeCarbChangeDate) || !isLocalDate(item.largeCarbChangeDate)))
    ) {
      throw new Error("Nutričný profil v importe nie je platný.");
    }
    nutrition = item as unknown as NutritionPreferences;
  }

  const profile: TrackerProfile = {
    schemaVersion: 2,
    startDate: value.startDate,
    startingWeightKg: value.startingWeightKg,
    trainingCalories: value.trainingCalories,
    restCalories: value.restCalories,
    proteinGrams: value.proteinGrams,
    fatGrams: value.fatGrams,
    targetGainMinPct: RECOMMENDATION_CONFIG.targetGainMinPctPerWeek,
    targetGainMaxPct: RECOMMENDATION_CONFIG.targetGainMaxPctPerWeek,
    ...(nutrition ? { nutrition } : {})
  };
  if (validateTrackerProfile(profile).length > 0) {
    throw new Error("Profil v importe nie je platný.");
  }
  return profile;
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (!finite(value)) throw new Error("Import obsahuje nečíselnú hodnotu.");
  return value;
}

function normalizeDaily(value: Row): DailyEntry {
  if (!text(value.date) || !isLocalDate(value.date) || !finite(value.updatedAtMs)) {
    throw new Error("Denný záznam v importe nie je platný.");
  }
  if (value.dayTypeOverride !== undefined && value.dayTypeOverride !== "training" && value.dayTypeOverride !== "rest") {
    throw new Error(`Denný záznam ${value.date} nie je platný.`);
  }

  const entry: DailyEntry = {
    date: value.date,
    dayTypeOverride: value.dayTypeOverride,
    weightKg: optionalNumber(value.weightKg),
    waistCm: optionalNumber(value.waistCm),
    calories: optionalNumber(value.calories),
    sleepScore: optionalNumber(value.sleepScore),
    readinessScore: optionalNumber(value.readinessScore),
    trainingQualityScore: optionalNumber(value.trainingQualityScore),
    updatedAtMs: value.updatedAtMs
  };
  if (validateDailyEntry(entry).length) {
    throw new Error(`Denný záznam ${entry.date} nie je platný.`);
  }
  return entry;
}

function normalizeExercise(value: Row): Exercise {
  if (
    !text(value.id) ||
    !text(value.name) ||
    !text(value.muscleGroup) ||
    !finite(value.repMin) ||
    !finite(value.repMax) ||
    typeof value.isMain !== "boolean" ||
    (value.archivedAtMs !== undefined && !finite(value.archivedAtMs))
  ) {
    throw new Error("Cvik v importe nie je platný.");
  }

  return {
    id: value.id,
    name: value.name,
    muscleGroup: value.muscleGroup,
    repMin: value.repMin,
    repMax: value.repMax,
    isMain: value.isMain,
    archivedAtMs: value.archivedAtMs
  };
}

function normalizeTrainingDay(value: Row): TrainingDayPlan {
  const categoryNames = value.categoryNames;
  if (
    !Number.isInteger(value.weekday) ||
    (value.weekday as number) < 1 ||
    (value.weekday as number) > 7 ||
    !text(value.label) ||
    typeof value.enabled !== "boolean" ||
    !Array.isArray(value.exerciseIds) ||
    !value.exerciseIds.every(text) ||
    (categoryNames !== undefined && (!Array.isArray(categoryNames) || !categoryNames.every(text)))
  ) {
    throw new Error("Tréningový deň v importe nie je platný.");
  }

  return {
    weekday: value.weekday as TrainingDayPlan["weekday"],
    label: value.label,
    enabled: value.enabled,
    exerciseIds: value.exerciseIds,
    categoryNames: categoryNames ?? []
  };
}

function normalizeWorkingSet(value: unknown): WorkingSet {
  if (!isRow(value) || !finite(value.weightKg) || !finite(value.reps) || !finite(value.rir) || !finite(value.estimated1RmKg)) {
    throw new Error("Pracovná séria v importe nie je platná.");
  }
  return {
    weightKg: value.weightKg,
    reps: value.reps,
    rir: value.rir,
    estimated1RmKg: value.estimated1RmKg
  };
}

function normalizeTopSet(value: Row): TopSet {
  if (
    !text(value.id) ||
    !text(value.date) ||
    !isLocalDate(value.date) ||
    !text(value.exerciseId) ||
    !finite(value.weightKg) ||
    !finite(value.reps) ||
    !finite(value.rir) ||
    !finite(value.estimated1RmKg) ||
    !finite(value.updatedAtMs)
  ) {
    throw new Error("Top set v importe nie je platný.");
  }
  const topSet: TopSet = {
    id: value.id,
    date: value.date,
    exerciseId: value.exerciseId,
    weightKg: value.weightKg,
    reps: value.reps,
    rir: value.rir,
    note: text(value.note) ? value.note : undefined,
    estimated1RmKg: value.estimated1RmKg,
    sets: value.sets === undefined ? undefined : expectArray(value.sets).map(normalizeWorkingSet),
    updatedAtMs: value.updatedAtMs
  };
  if (validateTopSet(topSet).length) {
    throw new Error(`Top set ${topSet.id} nie je platný.`);
  }
  return topSet;
}

function normalizeMacro(value: unknown): MacroTargets {
  if (!isRow(value) || !finite(value.calories) || !finite(value.proteinGrams) || !finite(value.carbsGrams) || !finite(value.fatGrams)) {
    throw new Error("Kalorický cieľ v importe nie je platný.");
  }
  return {
    calories: value.calories,
    proteinGrams: value.proteinGrams,
    carbsGrams: value.carbsGrams,
    fatGrams: value.fatGrams
  };
}

function normalizeTarget(value: Row): TargetPeriod {
  if (!text(value.id) || !text(value.effectiveDate) || !isLocalDate(value.effectiveDate) || !text(value.reason) || !finite(value.createdAtMs)) {
    throw new Error("Cieľ v importe nie je platný.");
  }
  if (
    (value.engineVersion !== undefined && !text(value.engineVersion)) ||
    (value.configVersion !== undefined && !text(value.configVersion)) ||
    (value.adaptiveTdeeKcal !== undefined && !finite(value.adaptiveTdeeKcal)) ||
    (value.averageCalories !== undefined && !finite(value.averageCalories)) ||
    (value.source !== undefined && !["initial", "manual", "recommendation"].includes(String(value.source)))
  ) {
    throw new Error("Cieľ v importe nie je platný.");
  }
  return {
    id: value.id,
    effectiveDate: value.effectiveDate,
    training: normalizeMacro(value.training),
    rest: normalizeMacro(value.rest),
    reason: value.reason,
    createdAtMs: value.createdAtMs,
    ...(text(value.engineVersion) ? { engineVersion: value.engineVersion } : {}),
    ...(text(value.configVersion) ? { configVersion: value.configVersion } : {}),
    ...(finite(value.adaptiveTdeeKcal) ? { adaptiveTdeeKcal: value.adaptiveTdeeKcal } : {}),
    ...(finite(value.averageCalories) ? { averageCalories: value.averageCalories } : {}),
    ...(["initial", "manual", "recommendation"].includes(String(value.source))
      ? { source: value.source as TargetPeriod["source"] }
      : {})
  };
}

function normalizeRecommendationMetrics(
  value: Row,
  windowStart: string,
  windowEnd: string
): RecommendationMetrics {
  const weightEntries = finite(value.weightEntries)
    ? value.weightEntries
    : finite(value.validWeightsWeek1) && finite(value.validWeightsWeek2)
      ? value.validWeightsWeek1 + value.validWeightsWeek2
      : Number.NaN;
  const waistEntries = finite(value.waistEntries) ? value.waistEntries : value.waistDays;
  const weeklyWaistChangeCm = finite(value.weeklyWaistChangeCm)
    ? value.weeklyWaistChangeCm
    : value.waistChangeCm;
  const observationSpanDays = finite(value.observationSpanDays)
    ? value.observationSpanDays
    : Math.max(
        1,
        Math.round(
          (new Date(`${windowEnd}T12:00:00`).getTime() -
            new Date(`${windowStart}T12:00:00`).getTime()) /
            86_400_000
        ) + 1
      );
  const required = [
    weightEntries,
    value.calorieDays,
    waistEntries,
    observationSpanDays,
    value.calorieMeanAbsoluteErrorPct,
    value.weeklyWeightChangePct,
    value.weeklyWeightChangeKg,
    weeklyWaistChangeCm
  ];
  if (
    required.some((field) => !finite(field)) ||
    typeof value.repeatedExerciseDecline !== "boolean" ||
    [value.performancePercent, value.averageSleep, value.averageReadiness, value.averageTrainingQuality]
      .some((field) => field !== null && !finite(field))
  ) {
    throw new Error("Metriky odporúčania v importe nie sú platné.");
  }
  return {
    weightEntries,
    calorieDays: value.calorieDays as number,
    waistEntries: waistEntries as number,
    observationSpanDays,
    averageCalories: finite(value.averageCalories) ? value.averageCalories : 0,
    averageWeightKg: finite(value.averageWeightKg) ? value.averageWeightKg : 0,
    calorieMeanAbsoluteErrorPct: value.calorieMeanAbsoluteErrorPct as number,
    weeklyWeightChangePct: value.weeklyWeightChangePct as number,
    weeklyWeightChangeKg: value.weeklyWeightChangeKg as number,
    weeklyWaistChangeCm: weeklyWaistChangeCm as number,
    performancePercent: value.performancePercent as number | null,
    repeatedExerciseDecline: value.repeatedExerciseDecline,
    averageSleep: value.averageSleep as number | null,
    averageReadiness: value.averageReadiness as number | null,
    averageTrainingQuality: value.averageTrainingQuality as number | null
  };
}

function normalizeRecommendation(value: Row): StoredRecommendation {
  if (
    !text(value.id) ||
    !text(value.windowStart) ||
    !isLocalDate(value.windowStart) ||
    !text(value.windowEnd) ||
    !isLocalDate(value.windowEnd) ||
    !["pending", "accepted", "rejected", "insufficient", "hold"].includes(String(value.status)) ||
    !text(value.action) ||
    !finite(value.calorieDeltaTraining) ||
    !finite(value.calorieDeltaRest) ||
    !["low", "medium", "high"].includes(String(value.confidence)) ||
    !Array.isArray(value.reasonCodes) ||
    !value.reasonCodes.every(text) ||
    !Array.isArray(value.missingData) ||
    !value.missingData.every(text) ||
    !isRow(value.metrics)
  ) {
    throw new Error("Odporúčanie v importe nie je platné.");
  }

  const metrics = normalizeRecommendationMetrics(
    value.metrics,
    value.windowStart,
    value.windowEnd
  );
  if (value.adaptiveTdee !== undefined) {
    if (!isRow(value.adaptiveTdee)) throw new Error("Adaptívny TDEE v importe nie je platný.");
    const adaptive = value.adaptiveTdee;
    if (
      !finite(adaptive.kcal) ||
      !finite(adaptive.lowKcal) ||
      !finite(adaptive.highKcal) ||
      !finite(adaptive.observedKcal) ||
      !["medium", "high"].includes(String(adaptive.confidence)) ||
      adaptive.method !== "energy_balance_rolling"
    ) {
      throw new Error("Adaptívny TDEE v importe nie je platný.");
    }
  }
  const quality = evaluateDataQuality(metrics);
  return {
    ...value,
    schemaVersion: 2,
    engineVersion: text(value.engineVersion) ? value.engineVersion : "1.x-legacy",
    configVersion: text(value.configVersion) ? value.configVersion : "legacy",
    generatedAtMs: finite(value.generatedAtMs) ? value.generatedAtMs : 0,
    metrics,
    dataQuality: quality,
    isProvisional: quality.level !== "high"
  } as unknown as StoredRecommendation;
}

export function normalizeImportedSnapshot(value: unknown): TrackerSnapshot {
  if (!isRow(value)) {
    throw new Error("Importovaný JSON nemá očakávaný formát.");
  }

  return {
    profile: normalizeProfile(value.profile),
    dailyEntries: expectArray(value.dailyEntries).map(normalizeDaily),
    exercises: expectArray(value.exercises).map(normalizeExercise),
    trainingDays: expectArray(value.trainingDays).map(normalizeTrainingDay),
    topSets: expectArray(value.topSets).map(normalizeTopSet),
    targets: expectArray(value.targets ?? value.targetHistory).map(normalizeTarget),
    recommendations: expectArray(value.recommendations).map(normalizeRecommendation)
  };
}
