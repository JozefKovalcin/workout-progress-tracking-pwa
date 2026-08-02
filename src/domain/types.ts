export type LocalDate = `${number}-${number}-${number}`;
export type DayType = "training" | "rest";
export type RecommendationStatus = "pending" | "accepted" | "rejected" | "insufficient" | "hold";
export type Confidence = "low" | "medium" | "high";
export type NutritionPhase = "lean_bulk";
export type TrainingExperience = "intermediate" | "advanced";
export type SexForEquation = "male" | "female";

export interface NutritionPreferences {
  phase: NutritionPhase;
  experience: TrainingExperience;
  ageYears?: number;
  heightCm?: number;
  sexForEquation?: SexForEquation;
  bodyFatPercent?: number;
  measuredRmrKcal?: number;
  activityFactor: number;
  proteinGPerKg: number;
  fatGPerKg: number;
  trainingDayPremiumKcal: number;
  creatineChangeDate?: LocalDate;
  largeCarbChangeDate?: LocalDate;
  setupCompletedAtMs?: number;
}

export interface TrackerProfile {
  schemaVersion?: 2;
  startDate: LocalDate;
  startingWeightKg: number;
  trainingCalories: number;
  restCalories: number;
  proteinGrams: number;
  fatGrams: number;
  /** @deprecated Retained only so older backups continue to load. */
  evaluationDays?: 14;
  targetGainMinPct: number;
  targetGainMaxPct: number;
  nutrition?: NutritionPreferences;
}

export interface DailyEntry {
  date: LocalDate;
  dayTypeOverride?: DayType;
  weightKg?: number;
  waistCm?: number;
  calories?: number;
  sleepScore?: number;
  readinessScore?: number;
  trainingQualityScore?: number;
  updatedAtMs: number;
}

export interface Exercise {
  id: string;
  name: string;
  muscleGroup: string;
  repMin: number;
  repMax: number;
  isMain: boolean;
  archivedAtMs?: number;
}

export interface TrainingDayPlan {
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
  enabled: boolean;
  exerciseIds: string[];
  categoryNames?: string[];
}

export interface WorkingSet {
  weightKg: number;
  reps: number;
  rir: number;
  estimated1RmKg: number;
}

export interface TopSet {
  id: string;
  date: LocalDate;
  exerciseId: string;
  weightKg: number;
  reps: number;
  rir: number;
  note?: string;
  estimated1RmKg: number;
  sets?: WorkingSet[];
  updatedAtMs: number;
}

export interface MacroTargets {
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
}

export interface TargetPeriod {
  id: string;
  effectiveDate: LocalDate;
  training: MacroTargets;
  rest: MacroTargets;
  reason: string;
  createdAtMs: number;
  engineVersion?: string;
  configVersion?: string;
  adaptiveTdeeKcal?: number;
  averageCalories?: number;
  source?: "initial" | "manual" | "recommendation";
}
