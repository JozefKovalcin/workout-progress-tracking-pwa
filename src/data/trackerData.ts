import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  waitForPendingWrites,
  writeBatch,
  type DocumentData,
  type Unsubscribe
} from "firebase/firestore";
import { calculateMacros } from "../domain/macros";
import { isLocalDate } from "../domain/date";
import {
  RECOMMENDATION_CONFIG,
  RECOMMENDATION_CONFIG_VERSION,
  RECOMMENDATION_ENGINE_VERSION
} from "../domain/recommendationConfig";
import { evaluateDataQuality } from "../domain/recommendations";
import type { AdaptiveTdeeEstimate } from "../domain/adaptiveTdee";
import { CALIBRATION_PROFILE, DEFAULT_EXERCISES, DEFAULT_TRAINING_DAYS } from "../domain/defaults";
import type {
  DailyEntry,
  Exercise,
  LocalDate,
  TargetPeriod,
  TopSet,
  TrackerProfile,
  TrainingDayPlan
} from "../domain/types";
import { validateTopSet, validateTrackerProfile } from "../domain/validation";
import type {
  RecommendationMetrics,
  RecommendationResult
} from "../domain/recommendations";
import { db } from "./firebase";
import {
  signInWithGoogle,
  signOutCurrentUser,
  subscribeUser
} from "./firebaseAuth";
import { syncStore } from "./syncStore";

export interface StoredRecommendation extends RecommendationResult {
  schemaVersion: 2;
  engineVersion: string;
  configVersion: string;
  generatedAtMs: number;
  id: string;
  windowStart: LocalDate;
  windowEnd: LocalDate;
  metrics: RecommendationMetrics;
  adaptiveTdee?: AdaptiveTdeeEstimate;
  decidedAtMs?: number;
}

export interface TrackerSnapshot {
  profile: TrackerProfile | null;
  dailyEntries: DailyEntry[];
  exercises: Exercise[];
  trainingDays: TrainingDayPlan[];
  topSets: TopSet[];
  targets: TargetPeriod[];
  recommendations: StoredRecommendation[];
}

export interface TrackerDataSource {
  seedIfNeeded(uid: string): Promise<void>;
  subscribeTracker(uid: string, cb: (value: TrackerSnapshot) => void): Unsubscribe;
  saveDailyEntry(uid: string, value: DailyEntry): Promise<void>;
  saveTopSet(uid: string, value: TopSet): Promise<void>;
  saveExercise(uid: string, value: Exercise): Promise<void>;
  saveTrainingDay(uid: string, value: TrainingDayPlan): Promise<void>;
  saveProfile(
    uid: string,
    value: TrackerProfile,
    initialTarget?: TargetPeriod
  ): Promise<void>;
  decideRecommendation(
    uid: string,
    value: StoredRecommendation,
    nextTargets?: TargetPeriod
  ): Promise<void>;
  exportAll(uid: string): Promise<Record<string, unknown>>;
  importAll?(uid: string, value: unknown): Promise<void>;
  reset?(): void;
}

const emptySnapshot = (): TrackerSnapshot => ({
  profile: null,
  dailyEntries: [],
  exercises: [],
  trainingDays: [],
  topSets: [],
  targets: [],
  recommendations: []
});

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === "string";
const stampMs = (value: DocumentData, key: string) =>
  finite(value[key]) ? value[key] : value.updatedAt?.toMillis?.() ?? value.createdAt?.toMillis?.() ?? Date.now();

function mapProfile(value: DocumentData): TrackerProfile | null {
  const legacyEvaluationIsValid =
    value.evaluationDays === undefined || value.evaluationDays === 14;
  const nutrition = value.nutrition as DocumentData | undefined;
  const optionalNutritionNumbers = [
    nutrition?.ageYears,
    nutrition?.heightCm,
    nutrition?.bodyFatPercent,
    nutrition?.measuredRmrKcal,
    nutrition?.setupCompletedAtMs
  ];
  const nutritionIsValid =
    nutrition === undefined ||
    (nutrition.phase === "lean_bulk" &&
      ["intermediate", "advanced"].includes(nutrition.experience) &&
      finite(nutrition.activityFactor) &&
      finite(nutrition.proteinGPerKg) &&
      finite(nutrition.fatGPerKg) &&
      finite(nutrition.trainingDayPremiumKcal) &&
      optionalNutritionNumbers.every((field) => field === undefined || finite(field)) &&
      (nutrition.sexForEquation === undefined || ["male", "female"].includes(nutrition.sexForEquation)) &&
      (nutrition.creatineChangeDate === undefined || isLocalDate(nutrition.creatineChangeDate)) &&
      (nutrition.largeCarbChangeDate === undefined || isLocalDate(nutrition.largeCarbChangeDate)));
  return isLocalDate(value.startDate) &&
    finite(value.startingWeightKg) &&
    finite(value.trainingCalories) &&
    finite(value.restCalories) &&
    finite(value.proteinGrams) &&
    finite(value.fatGrams) &&
    legacyEvaluationIsValid &&
    finite(value.targetGainMinPct) &&
    finite(value.targetGainMaxPct) &&
    nutritionIsValid
    ? (() => {
        const profile = Object.fromEntries(
          Object.entries(value).filter(
            ([key]) => key !== "evaluationDays" && key !== "updatedAt"
          )
        );
        const candidate = {
          ...profile,
          schemaVersion: 2,
          targetGainMinPct: RECOMMENDATION_CONFIG.targetGainMinPctPerWeek,
          targetGainMaxPct: RECOMMENDATION_CONFIG.targetGainMaxPctPerWeek
        } as TrackerProfile;
        return validateTrackerProfile(candidate).length === 0 ? candidate : null;
      })()
    : null;
}

function mapDaily(value: DocumentData): DailyEntry | null {
  if (!isLocalDate(value.date)) return null;
  const numeric = ["weightKg", "waistCm", "calories", "sleepScore", "readinessScore", "trainingQualityScore"];
  if (numeric.some((key) => value[key] !== undefined && !finite(value[key]))) return null;
  if (value.dayTypeOverride !== undefined && value.dayTypeOverride !== "training" && value.dayTypeOverride !== "rest") return null;
  return { ...value, updatedAtMs: stampMs(value, "updatedAtMs") } as DailyEntry;
}

function mapExercise(value: DocumentData, id: string): Exercise | null {
  return text(value.name) &&
    text(value.muscleGroup) &&
    finite(value.repMin) &&
    finite(value.repMax) &&
    typeof value.isMain === "boolean" &&
    (value.archivedAtMs === undefined || finite(value.archivedAtMs))
    ? { ...value, id } as Exercise
    : null;
}

function mapDay(value: DocumentData): TrainingDayPlan | null {
  const categoryNames = value.categoryNames;
  return Number.isInteger(value.weekday) &&
    value.weekday >= 1 &&
    value.weekday <= 7 &&
    text(value.label) &&
    typeof value.enabled === "boolean" &&
    Array.isArray(value.exerciseIds) &&
    value.exerciseIds.every(text) &&
    (categoryNames === undefined || (Array.isArray(categoryNames) && categoryNames.every(text)))
    ? { ...value, categoryNames: categoryNames ?? [] } as TrainingDayPlan
    : null;
}

function mapTopSet(value: DocumentData, id: string): TopSet | null {
  if (!(isLocalDate(value.date) &&
    text(value.exerciseId) &&
    finite(value.weightKg) &&
    finite(value.reps) &&
    finite(value.rir) &&
    finite(value.estimated1RmKg))) {
    return null;
  }
  if (
    value.sets !== undefined &&
    (!Array.isArray(value.sets) ||
      value.sets.length !== 2 ||
      value.sets.some((set: DocumentData) =>
        !set ||
        !finite(set.weightKg) ||
        !finite(set.reps) ||
        !finite(set.rir) ||
        !finite(set.estimated1RmKg)
      ))
  ) {
    return null;
  }
  const candidate = {
    ...value,
    id,
    updatedAtMs: stampMs(value, "updatedAtMs")
  } as TopSet;
  return validateTopSet(candidate).length === 0 ? candidate : null;
}

function mapTarget(value: DocumentData, id: string): TargetPeriod | null {
  const macro = (row: unknown) => {
    const item = row as DocumentData;
    return item && finite(item.calories) && finite(item.proteinGrams) && finite(item.carbsGrams) && finite(item.fatGrams);
  };
  const metadataIsValid =
    (value.engineVersion === undefined || text(value.engineVersion)) &&
    (value.configVersion === undefined || text(value.configVersion)) &&
    (value.adaptiveTdeeKcal === undefined || finite(value.adaptiveTdeeKcal)) &&
    (value.averageCalories === undefined || finite(value.averageCalories)) &&
    (value.source === undefined || ["initial", "manual", "recommendation"].includes(value.source));
  return isLocalDate(value.effectiveDate) && macro(value.training) && macro(value.rest) && text(value.reason) && metadataIsValid
    ? { ...value, id, createdAtMs: stampMs(value, "createdAtMs") } as TargetPeriod
    : null;
}

function mapRecommendation(value: DocumentData, id: string): StoredRecommendation | null {
  const metrics = value.metrics as DocumentData | undefined;
  if (!metrics || !isLocalDate(value.windowStart) || !isLocalDate(value.windowEnd)) {
    return null;
  }
  const weightEntries = finite(metrics.weightEntries)
    ? metrics.weightEntries
    : finite(metrics.validWeightsWeek1) && finite(metrics.validWeightsWeek2)
      ? metrics.validWeightsWeek1 + metrics.validWeightsWeek2
      : Number.NaN;
  const waistEntries = finite(metrics.waistEntries)
    ? metrics.waistEntries
    : metrics.waistDays;
  const weeklyWaistChangeCm = finite(metrics.weeklyWaistChangeCm)
    ? metrics.weeklyWaistChangeCm
    : metrics.waistChangeCm;
  const observationSpanDays = finite(metrics.observationSpanDays)
    ? metrics.observationSpanDays
    : Math.max(
        1,
        Math.round(
          (new Date(`${value.windowEnd}T12:00:00`).getTime() -
            new Date(`${value.windowStart}T12:00:00`).getTime()) /
            86_400_000
        ) + 1
      );
  const normalizedMetrics: RecommendationMetrics = {
    weightEntries,
    calorieDays: metrics.calorieDays,
    waistEntries,
    observationSpanDays,
    averageCalories: finite(metrics.averageCalories) ? metrics.averageCalories : 0,
    averageWeightKg: finite(metrics.averageWeightKg) ? metrics.averageWeightKg : 0,
    calorieMeanAbsoluteErrorPct: metrics.calorieMeanAbsoluteErrorPct,
    weeklyWeightChangePct: metrics.weeklyWeightChangePct,
    weeklyWeightChangeKg: metrics.weeklyWeightChangeKg,
    weeklyWaistChangeCm,
    performancePercent: metrics.performancePercent,
    repeatedExerciseDecline: metrics.repeatedExerciseDecline,
    averageSleep: metrics.averageSleep,
    averageReadiness: metrics.averageReadiness,
    averageTrainingQuality: metrics.averageTrainingQuality
  };
  const metricNumbers = [
    normalizedMetrics.weightEntries,
    normalizedMetrics.calorieDays,
    normalizedMetrics.waistEntries,
    normalizedMetrics.observationSpanDays,
    normalizedMetrics.averageCalories,
    normalizedMetrics.averageWeightKg,
    normalizedMetrics.calorieMeanAbsoluteErrorPct,
    normalizedMetrics.weeklyWeightChangePct,
    normalizedMetrics.weeklyWeightChangeKg,
    normalizedMetrics.weeklyWaistChangeCm
  ];
  const optionalMetrics = ["performancePercent", "averageSleep", "averageReadiness", "averageTrainingQuality"];
  const adaptiveTdee = value.adaptiveTdee as DocumentData | undefined;
  const adaptiveTdeeIsValid =
    adaptiveTdee === undefined ||
    (finite(adaptiveTdee.kcal) &&
      finite(adaptiveTdee.lowKcal) &&
      finite(adaptiveTdee.highKcal) &&
      finite(adaptiveTdee.observedKcal) &&
      ["medium", "high"].includes(adaptiveTdee.confidence) &&
      adaptiveTdee.method === "energy_balance_rolling");
  if (!(
    ["pending", "accepted", "rejected", "insufficient", "hold"].includes(value.status) &&
    ["increase_training", "increase_all", "decrease_all", "none"].includes(value.action) &&
    finite(value.calorieDeltaTraining) &&
    finite(value.calorieDeltaRest) &&
    ["low", "medium", "high"].includes(value.confidence) &&
    Array.isArray(value.reasonCodes) && value.reasonCodes.every(text) &&
    Array.isArray(value.missingData) && value.missingData.every(text) &&
    metricNumbers.every(finite) &&
    optionalMetrics.every((key) => metrics[key] === null || finite(metrics[key])) &&
    typeof metrics.repeatedExerciseDecline === "boolean" &&
    adaptiveTdeeIsValid
  )) return null;

  const dataQuality = value.dataQuality as DocumentData | undefined;
  const normalizedQuality =
    dataQuality &&
    ["low", "medium", "high"].includes(dataQuality.level) &&
    finite(dataQuality.score) &&
    Array.isArray(dataQuality.messages) &&
    dataQuality.messages.every(text)
      ? dataQuality
      : evaluateDataQuality(normalizedMetrics);
  return {
    ...value,
    id,
    schemaVersion: 2,
    engineVersion: text(value.engineVersion)
      ? value.engineVersion
      : "1.x-legacy",
    configVersion: text(value.configVersion)
      ? value.configVersion
      : "legacy",
    generatedAtMs: finite(value.generatedAtMs)
      ? value.generatedAtMs
      : stampMs(value, "createdAtMs"),
    metrics: normalizedMetrics,
    dataQuality: normalizedQuality,
    isProvisional:
      typeof value.isProvisional === "boolean"
        ? value.isProvisional
        : normalizedQuality.level !== "high"
  } as StoredRecommendation;
}

function path(uid: string, name: string) {
  return collection(db, "users", uid, name);
}

function firestoreData<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, fieldValue]) => fieldValue !== undefined)
  );
}

async function queued(write: Promise<unknown>) {
  await write;
  syncStore.markLocal();
  void waitForPendingWrites(db).then(syncStore.markSynced, syncStore.markError);
}

export { signInWithGoogle, signOutCurrentUser, subscribeUser };

export async function seedIfNeeded(uid: string) {
  const profileRef = doc(db, "users", uid, "profile", "main");
  if ((await getDoc(profileRef)).exists()) return;
  const targetHistoryRef = path(uid, "targetHistory");
  const exercisesRef = path(uid, "exercises");
  const trainingDaysRef = path(uid, "trainingDays");
  const target = {
    id: CALIBRATION_PROFILE.startDate,
    effectiveDate: CALIBRATION_PROFILE.startDate,
    training: calculateMacros(
      CALIBRATION_PROFILE.trainingCalories,
      CALIBRATION_PROFILE.proteinGrams,
      CALIBRATION_PROFILE.fatGrams
    ),
    rest: calculateMacros(
      CALIBRATION_PROFILE.restCalories,
      CALIBRATION_PROFILE.proteinGrams,
      CALIBRATION_PROFILE.fatGrams
    ),
    reason: "Počiatočná kalibrácia",
    createdAtMs: Date.now(),
    engineVersion: RECOMMENDATION_ENGINE_VERSION,
    configVersion: RECOMMENDATION_CONFIG_VERSION,
    averageCalories: Math.round(
      (CALIBRATION_PROFILE.trainingCalories *
        DEFAULT_TRAINING_DAYS.filter((day) => day.enabled).length +
        CALIBRATION_PROFILE.restCalories *
        DEFAULT_TRAINING_DAYS.filter((day) => !day.enabled).length) /
        7
    ),
    source: "initial"
  } satisfies TargetPeriod;
  const [targetSnap, exercisesSnap, trainingDaysSnap] = await Promise.all([
    getDoc(doc(targetHistoryRef, target.id)),
    getDocs(exercisesRef),
    getDocs(trainingDaysRef)
  ]);

  const batch = writeBatch(db);
  batch.set(profileRef, firestoreData({ ...CALIBRATION_PROFILE, updatedAt: serverTimestamp() }));
  if (!targetSnap.exists()) {
    batch.set(doc(targetHistoryRef, target.id), firestoreData({ ...target, createdAt: serverTimestamp() }));
  }
  if (exercisesSnap.empty) {
    DEFAULT_EXERCISES.forEach((exercise) =>
      batch.set(doc(exercisesRef, exercise.id), firestoreData({ ...exercise, updatedAt: serverTimestamp() }))
    );
  }
  if (trainingDaysSnap.empty) {
    DEFAULT_TRAINING_DAYS.forEach((day) =>
      batch.set(doc(trainingDaysRef, String(day.weekday)), firestoreData({ ...day, updatedAt: serverTimestamp() }))
    );
  }
  await queued(batch.commit());
}

export function subscribeTracker(uid: string, cb: (value: TrackerSnapshot) => void) {
  const value = emptySnapshot();
  const emit = () => cb({
    ...value,
    dailyEntries: [...value.dailyEntries].sort((a, b) => a.date.localeCompare(b.date)),
    exercises: [...value.exercises].sort((a, b) => a.name.localeCompare(b.name)),
    trainingDays: [...value.trainingDays].sort((a, b) => a.weekday - b.weekday),
    topSets: [...value.topSets].sort((a, b) => a.date.localeCompare(b.date)),
    targets: [...value.targets].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)),
    recommendations: [...value.recommendations].sort((a, b) => a.windowEnd.localeCompare(b.windowEnd))
  });
  const unsubs = [
    onSnapshot(doc(db, "users", uid, "profile", "main"), (snap) => {
      value.profile = snap.exists() ? mapProfile(snap.data()) : null;
      emit();
    }),
    onSnapshot(path(uid, "dailyEntries"), (snap) => {
      value.dailyEntries = snap.docs.map((row) => mapDaily(row.data())).filter((row): row is DailyEntry => row !== null);
      emit();
    }),
    onSnapshot(path(uid, "exercises"), (snap) => {
      value.exercises = snap.docs.map((row) => mapExercise(row.data(), row.id)).filter((row): row is Exercise => row !== null);
      emit();
    }),
    onSnapshot(path(uid, "trainingDays"), (snap) => {
      value.trainingDays = snap.docs.map((row) => mapDay(row.data())).filter((row): row is TrainingDayPlan => row !== null);
      emit();
    }),
    onSnapshot(path(uid, "topSets"), (snap) => {
      value.topSets = snap.docs.map((row) => mapTopSet(row.data(), row.id)).filter((row): row is TopSet => row !== null);
      emit();
    }),
    onSnapshot(path(uid, "targetHistory"), (snap) => {
      value.targets = snap.docs.map((row) => mapTarget(row.data(), row.id)).filter((row): row is TargetPeriod => row !== null);
      emit();
    }),
    onSnapshot(path(uid, "recommendations"), (snap) => {
      value.recommendations = snap.docs.map((row) => mapRecommendation(row.data(), row.id)).filter((row): row is StoredRecommendation => row !== null);
      emit();
    })
  ];
  return () => unsubs.forEach((unsubscribe) => unsubscribe());
}

export const saveDailyEntry = (uid: string, value: DailyEntry) =>
  queued(setDoc(doc(path(uid, "dailyEntries"), value.date), firestoreData({ ...value, updatedAt: serverTimestamp() })));
export const saveTopSet = (uid: string, value: TopSet) =>
  queued(setDoc(doc(path(uid, "topSets"), value.id), firestoreData({ ...value, updatedAt: serverTimestamp() })));
export const saveExercise = (uid: string, value: Exercise) =>
  queued(setDoc(doc(path(uid, "exercises"), value.id), firestoreData({ ...value, updatedAt: serverTimestamp() })));
export const saveTrainingDay = (uid: string, value: TrainingDayPlan) =>
  queued(setDoc(doc(path(uid, "trainingDays"), String(value.weekday)), firestoreData({ ...value, updatedAt: serverTimestamp() })));
export const saveProfile = (
  uid: string,
  value: TrackerProfile,
  initialTarget?: TargetPeriod
) => {
  const batch = writeBatch(db);
  batch.set(
    doc(db, "users", uid, "profile", "main"),
    firestoreData({ ...value, updatedAt: serverTimestamp() })
  );
  if (initialTarget) {
    batch.set(
      doc(path(uid, "targetHistory"), initialTarget.id),
      firestoreData({
        ...initialTarget,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      })
    );
  }
  return queued(batch.commit());
};

const inFlightRecommendationDecisions = new Set<string>();

export async function decideRecommendation(
  uid: string,
  value: StoredRecommendation,
  nextTargets?: TargetPeriod
) {
  const lockKey = `${uid}:${value.id}`;
  if (inFlightRecommendationDecisions.has(lockKey)) {
    throw new Error("Rozhodnutie sa už ukladá.");
  }
  inFlightRecommendationDecisions.add(lockKey);

  try {
    const batch = writeBatch(db);
    batch.set(doc(path(uid, "recommendations"), value.id), firestoreData({ ...value, decidedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    if (nextTargets) {
      batch.set(doc(path(uid, "targetHistory"), nextTargets.id), firestoreData({ ...nextTargets, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    }
    await queued(batch.commit());
  } finally {
    inFlightRecommendationDecisions.delete(lockKey);
  }
}

export async function exportAll(uid: string) {
  const names = ["dailyEntries", "exercises", "trainingDays", "topSets", "targetHistory", "recommendations"] as const;
  const profile = await getDoc(doc(db, "users", uid, "profile", "main"));
  const rows = await Promise.all(names.map(async (name) => [
    name,
    (await getDocs(path(uid, name))).docs.map((item) => ({ id: item.id, ...item.data() }))
  ] as const));
  return { profile: profile.data() ?? null, ...Object.fromEntries(rows) };
}

export const cloudTrackerData: TrackerDataSource = {
  seedIfNeeded,
  subscribeTracker,
  saveDailyEntry,
  saveTopSet,
  saveExercise,
  saveTrainingDay,
  saveProfile,
  decideRecommendation,
  exportAll
};
