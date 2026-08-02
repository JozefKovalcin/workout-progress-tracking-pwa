import { calculateMacros } from "../domain/macros";
import { CALIBRATION_PROFILE, DEFAULT_EXERCISES, DEFAULT_TRAINING_DAYS } from "../domain/defaults";
import {
  RECOMMENDATION_CONFIG_VERSION,
  RECOMMENDATION_ENGINE_VERSION
} from "../domain/recommendationConfig";
import type {
  DailyEntry,
  Exercise,
  TargetPeriod,
  TopSet,
  TrackerProfile,
  TrainingDayPlan
} from "../domain/types";
import { syncStore } from "./syncStore";
import { normalizeImportedSnapshot } from "./importData";
import type {
  StoredRecommendation,
  TrackerDataSource,
  TrackerSnapshot
} from "./trackerData";

export const DEMO_STORAGE_KEY = "lean-bulk-tracker-demo-v1";

type DemoState = TrackerSnapshot;

const seedState = (): DemoState => ({
  profile: { ...CALIBRATION_PROFILE },
  dailyEntries: [],
  exercises: DEFAULT_EXERCISES.map((row) => ({ ...row })),
  trainingDays: DEFAULT_TRAINING_DAYS.map((row) => ({
    ...row,
    exerciseIds: [...row.exerciseIds],
    categoryNames: [...(row.categoryNames ?? [])]
  })),
  topSets: [],
  targets: [{
    id: CALIBRATION_PROFILE.startDate,
    effectiveDate: CALIBRATION_PROFILE.startDate,
    training: calculateMacros(CALIBRATION_PROFILE.trainingCalories, CALIBRATION_PROFILE.proteinGrams, CALIBRATION_PROFILE.fatGrams),
    rest: calculateMacros(CALIBRATION_PROFILE.restCalories, CALIBRATION_PROFILE.proteinGrams, CALIBRATION_PROFILE.fatGrams),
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
  }],
  recommendations: []
});

export function createDemoTrackerData(storage: Storage): TrackerDataSource {
  const listeners = new Set<(value: TrackerSnapshot) => void>();
  const inFlightRecommendationDecisions = new Set<string>();
  const read = (): DemoState => {
    try {
      const raw = storage.getItem(DEMO_STORAGE_KEY);
      return raw ? JSON.parse(raw) as DemoState : seedState();
    } catch {
      return seedState();
    }
  };
  const write = (value: DemoState) => {
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(value));
    syncStore.markLocal();
    listeners.forEach((listener) => listener(structuredClone(value)));
    queueMicrotask(syncStore.markSynced);
  };
  const upsert = <T, K extends keyof T>(rows: T[], value: T, key: K) => {
    const index = rows.findIndex((row) => row[key] === value[key]);
    if (index >= 0) rows[index] = value;
    else rows.push(value);
  };

  return {
    async seedIfNeeded() {
      if (!storage.getItem(DEMO_STORAGE_KEY)) write(seedState());
    },
    subscribeTracker(_uid, cb) {
      listeners.add(cb);
      cb(structuredClone(read()));
      return () => listeners.delete(cb);
    },
    async saveDailyEntry(_uid, value: DailyEntry) {
      const state = read();
      upsert(state.dailyEntries, value, "date");
      write(state);
    },
    async saveTopSet(_uid, value: TopSet) {
      const state = read();
      upsert(state.topSets, value, "id");
      write(state);
    },
    async saveExercise(_uid, value: Exercise) {
      const state = read();
      upsert(state.exercises, value, "id");
      write(state);
    },
    async saveTrainingDay(_uid, value: TrainingDayPlan) {
      const state = read();
      upsert(state.trainingDays, value, "weekday");
      write(state);
    },
    async saveProfile(_uid, value: TrackerProfile, initialTarget?: TargetPeriod) {
      const state = read();
      state.profile = value;
      if (initialTarget) upsert(state.targets, initialTarget, "id");
      write(state);
    },
    async decideRecommendation(uid, value: StoredRecommendation, nextTargets?: TargetPeriod) {
      const lockKey = `${uid}:${value.id}`;
      if (inFlightRecommendationDecisions.has(lockKey)) {
        throw new Error("Rozhodnutie sa už ukladá.");
      }
      inFlightRecommendationDecisions.add(lockKey);

      try {
        await Promise.resolve();
        const state = read();
        upsert(state.recommendations, value, "id");
        if (nextTargets) upsert(state.targets, nextTargets, "id");
        write(state);
      } finally {
        inFlightRecommendationDecisions.delete(lockKey);
      }
    },
    async exportAll() {
      return structuredClone(read()) as unknown as Record<string, unknown>;
    },
    async importAll(_uid, value: unknown) {
      write(normalizeImportedSnapshot(value));
    },
    reset() {
      storage.removeItem(DEMO_STORAGE_KEY);
      write(seedState());
    }
  };
}
