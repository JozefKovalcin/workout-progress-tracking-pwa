import { addDays } from "date-fns";
import { describe, expect, it, vi } from "vitest";
import { buildEvaluationMetrics, mean } from "./analytics";
import { fromLocalDate, toLocalDate } from "./date";
import type { PerformanceSummary } from "./performance";
import type { DailyEntry, LocalDate, MacroTargets } from "./types";

const TARGET: MacroTargets = {
  calories: 2_500,
  proteinGrams: 150,
  carbsGrams: 300,
  fatGrams: 75
};
const PERFORMANCE: PerformanceSummary = {
  overallPercent: 2.5,
  comparableExercises: 1,
  items: [],
  repeatedDeclineExerciseIds: []
};

function dateAt(offset: number): LocalDate {
  return toLocalDate(addDays(fromLocalDate("2026-06-01"), offset));
}

function entry(offset: number, overrides: Partial<DailyEntry> = {}): DailyEntry {
  return { date: dateAt(offset), updatedAtMs: offset + 1, ...overrides };
}

function build(
  entries: DailyEntry[],
  targetForDate: (date: LocalDate) => MacroTargets = () => TARGET,
  performance: PerformanceSummary = PERFORMANCE
) {
  return buildEvaluationMetrics(entries, targetForDate, performance);
}

describe("mean", () => {
  it("averages present values and propagates invalid supplied values", () => {
    expect(mean([1, undefined, 3])).toBe(2);
    expect(mean([undefined])).toBeNull();
    expect(mean([1, Number.NaN])).toBeNaN();
  });
});

describe("buildEvaluationMetrics", () => {
  it("builds rolling counts, averages, span and weekly trends", () => {
    const metrics = build(
      Array.from({ length: 6 }, (_, index) =>
        entry(index, {
          weightKg: 80 + index * 0.1,
          waistCm: 80 + index * 0.05,
          calories: TARGET.calories
        })
      )
    );

    expect(metrics.weightEntries).toBe(6);
    expect(metrics.calorieDays).toBe(6);
    expect(metrics.waistEntries).toBe(6);
    expect(metrics.observationSpanDays).toBe(6);
    expect(metrics.averageCalories).toBe(2_500);
    expect(metrics.averageWeightKg).toBeCloseTo(80.25);
    expect(metrics.weeklyWeightChangeKg).toBeCloseTo(0.7);
    expect(metrics.weeklyWeightChangePct).toBeCloseTo((0.7 / 80) * 100);
    expect(metrics.weeklyWaistChangeCm).toBeCloseTo(0.35);
    expect(metrics.calorieMeanAbsoluteErrorPct).toBe(0);
  });

  it("uses actual calendar spacing for sparse records", () => {
    const metrics = build([
      entry(0, { weightKg: 80 }),
      entry(6, { weightKg: 82 }),
      entry(7, { weightKg: 90 }),
      entry(8, { weightKg: 92 })
    ]);
    expect(metrics.observationSpanDays).toBe(9);
    expect(metrics.weeklyWeightChangeKg).toBeCloseTo(9.3935, 4);
  });

  it("deduplicates dates using the newest entry", () => {
    const metrics = build([
      entry(0, { weightKg: 70, calories: 2_000, updatedAtMs: 100 }),
      entry(0, { weightKg: 80, calories: 2_500, updatedAtMs: 200 }),
      entry(7, { weightKg: 90, updatedAtMs: 300 })
    ]);
    expect(metrics.weightEntries).toBe(2);
    expect(metrics.calorieDays).toBe(1);
    expect(metrics.averageWeightKg).toBe(85);
    expect(metrics.weeklyWeightChangeKg).toBe(10);
  });

  it("uses targets for each recorded date", () => {
    const targetForDate = vi.fn((date: LocalDate) => ({
      ...TARGET,
      calories: date === dateAt(0) ? 3_000 : 2_000
    }));
    const metrics = build(
      [entry(0, { calories: 3_000 }), entry(1, { calories: 2_000 })],
      targetForDate
    );
    expect(metrics.calorieMeanAbsoluteErrorPct).toBe(0);
    expect(metrics.averageCalories).toBe(2_500);
    expect(targetForDate).toHaveBeenCalledTimes(2);
  });

  it("returns explicit empty values", () => {
    expect(build([])).toEqual({
      weightEntries: 0,
      calorieDays: 0,
      waistEntries: 0,
      observationSpanDays: 0,
      averageCalories: Number.NaN,
      averageWeightKg: Number.NaN,
      calorieMeanAbsoluteErrorPct: Number.NaN,
      weeklyWeightChangePct: Number.NaN,
      weeklyWeightChangeKg: Number.NaN,
      weeklyWaistChangeCm: Number.NaN,
      performancePercent: 2.5,
      repeatedExerciseDecline: false,
      averageSleep: null,
      averageReadiness: null,
      averageTrainingQuality: null
    });
  });

  it("averages subjectives and passes performance context through", () => {
    const metrics = build(
      [
        entry(0, { sleepScore: 6, readinessScore: 5, trainingQualityScore: 7 }),
        entry(1, { sleepScore: 8, readinessScore: 9, trainingQualityScore: 9 })
      ],
      undefined,
      { ...PERFORMANCE, overallPercent: -1, repeatedDeclineExerciseIds: ["bench"] }
    );
    expect(metrics.averageSleep).toBe(7);
    expect(metrics.averageReadiness).toBe(7);
    expect(metrics.averageTrainingQuality).toBe(8);
    expect(metrics.performancePercent).toBe(-1);
    expect(metrics.repeatedExerciseDecline).toBe(true);
  });

  it("strictly validates supplied dates", () => {
    expect(() => build([{ date: "2026-02-30" as LocalDate, updatedAtMs: 1 }]))
      .toThrow('Invalid local date "2026-02-30": expected a real calendar date in YYYY-MM-DD format');
  });
});
