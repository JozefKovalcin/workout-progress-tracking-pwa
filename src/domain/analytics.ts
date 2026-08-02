import { differenceInCalendarDays } from "date-fns";
import { fromLocalDate } from "./date";
import type { PerformanceSummary } from "./performance";
import type { RecommendationMetrics } from "./recommendations";
import type { DailyEntry, LocalDate, MacroTargets } from "./types";

export function mean(
  values: Array<number | undefined>
): number | null {
  const present = values.filter(
    (value): value is number => value !== undefined
  );
  if (present.length === 0) {
    return null;
  }
  if (present.some((value) => !Number.isFinite(value))) {
    return Number.NaN;
  }

  return present.reduce((sum, value) => sum + value, 0) / present.length;
}

function finiteCount(values: Array<number | undefined>): number {
  return values.filter(
    (value): value is number =>
      value !== undefined && Number.isFinite(value)
  ).length;
}

function weeklyLinearTrend(
  points: Array<{ date: LocalDate; value: number | undefined }>
): number {
  const finitePoints = points.filter(
    (point): point is { date: LocalDate; value: number } =>
      point.value !== undefined && Number.isFinite(point.value)
  );
  if (finitePoints.length < 2) return Number.NaN;

  const firstDate = fromLocalDate(finitePoints[0].date);
  const coordinates = finitePoints.map((point) => ({
    x: differenceInCalendarDays(fromLocalDate(point.date), firstDate),
    y: point.value
  }));
  const meanX = coordinates.reduce((sum, point) => sum + point.x, 0) / coordinates.length;
  const meanY = coordinates.reduce((sum, point) => sum + point.y, 0) / coordinates.length;
  const denominator = coordinates.reduce(
    (sum, point) => sum + (point.x - meanX) ** 2,
    0
  );
  if (denominator === 0) return Number.NaN;

  const slopePerDay = coordinates.reduce(
    (sum, point) => sum + (point.x - meanX) * (point.y - meanY),
    0
  ) / denominator;
  return slopePerDay * 7;
}

function emptyMetrics(
  performance: PerformanceSummary
): RecommendationMetrics {
  return {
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
    performancePercent: performance.overallPercent,
    repeatedExerciseDecline:
      performance.repeatedDeclineExerciseIds.length > 0,
    averageSleep: null,
    averageReadiness: null,
    averageTrainingQuality: null
  };
}

export function buildEvaluationMetrics(
  entries: DailyEntry[],
  targetForDate: (date: LocalDate) => MacroTargets,
  performance: PerformanceSummary
): RecommendationMetrics {
  if (entries.length === 0) {
    return emptyMetrics(performance);
  }

  const entriesByDate = new Map<LocalDate, DailyEntry>();
  for (const entry of entries) {
    fromLocalDate(entry.date);
    const current = entriesByDate.get(entry.date);
    if (!current || entry.updatedAtMs >= current.updatedAtMs) {
      entriesByDate.set(entry.date, entry);
    }
  }

  const rollingEntries = [...entriesByDate.values()].sort((left, right) =>
    left.date.localeCompare(right.date)
  );
  const weightPoints = rollingEntries
    .filter((entry) => Number.isFinite(entry.weightKg))
    .map((entry) => ({ date: entry.date, value: entry.weightKg }));
  const weeklyWeightChangeKg = weeklyLinearTrend(weightPoints);
  const baselineWeight = weightPoints[0]?.value ?? Number.NaN;
  const weeklyWeightChangePct =
    baselineWeight !== 0 && Number.isFinite(baselineWeight) && Number.isFinite(weeklyWeightChangeKg)
      ? (weeklyWeightChangeKg / baselineWeight) * 100
      : Number.NaN;

  const waistPoints = rollingEntries.map((entry) => ({
    date: entry.date,
    value: entry.waistCm
  }));
  const calorieValues = rollingEntries.map((entry) => entry.calories);
  const calorieErrors = rollingEntries.map((entry) => {
    if (entry.calories === undefined) {
      return undefined;
    }
    if (!Number.isFinite(entry.calories)) {
      return Number.NaN;
    }

    const targetCalories = targetForDate(entry.date).calories;
    if (!Number.isFinite(targetCalories) || targetCalories <= 0) {
      return Number.NaN;
    }

    return (
      (Math.abs(entry.calories - targetCalories) / targetCalories) * 100
    );
  });
  const calorieErrorAverage = mean(calorieErrors);
  const averageCalories = mean(calorieValues);
  const averageWeightKg = mean(weightPoints.map((point) => point.value));
  const observationSpanDays = rollingEntries.length === 0
    ? 0
    : differenceInCalendarDays(
        fromLocalDate(rollingEntries.at(-1)!.date),
        fromLocalDate(rollingEntries[0].date)
      ) + 1;

  return {
    weightEntries: weightPoints.length,
    calorieDays: finiteCount(calorieValues),
    waistEntries: finiteCount(rollingEntries.map((entry) => entry.waistCm)),
    observationSpanDays,
    averageCalories: averageCalories ?? Number.NaN,
    averageWeightKg: averageWeightKg ?? Number.NaN,
    calorieMeanAbsoluteErrorPct:
      calorieErrorAverage === null ? Number.NaN : calorieErrorAverage,
    weeklyWeightChangePct,
    weeklyWeightChangeKg,
    weeklyWaistChangeCm: weeklyLinearTrend(waistPoints),
    performancePercent: performance.overallPercent,
    repeatedExerciseDecline:
      performance.repeatedDeclineExerciseIds.length > 0,
    averageSleep: mean(rollingEntries.map((entry) => entry.sleepScore)),
    averageReadiness: mean(
      rollingEntries.map((entry) => entry.readinessScore)
    ),
    averageTrainingQuality: mean(
      rollingEntries.map((entry) => entry.trainingQualityScore)
    )
  };
}
