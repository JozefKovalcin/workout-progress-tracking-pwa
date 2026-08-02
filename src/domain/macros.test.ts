import { describe, expect, it } from "vitest";
import { DEFAULT_TRAINING_DAYS } from "./defaults";
import {
  calculateLeanBulkMacros,
  calculateMacros,
  distributeWeeklyCalories,
  resolveDayType
} from "./macros";
import type { LocalDate } from "./types";

describe("calculateMacros", () => {
  it("calculates carbohydrate grams from the remaining calories", () => {
    expect(calculateMacros(2900, 180, 50)).toEqual({
      calories: 2900,
      proteinGrams: 180,
      carbsGrams: 432.5,
      fatGrams: 50
    });
  });

  it("derives protein and fat from current body weight", () => {
    expect(calculateLeanBulkMacros({
      calories: 2_800,
      weightKg: 80,
      proteinGPerKg: 1.8,
      fatGPerKg: 0.8
    })).toEqual({
      calories: 2_800,
      proteinGrams: 144,
      carbsGrams: 412,
      fatGrams: 64
    });
  });

  it("rejects macro settings outside the scientific guardrails", () => {
    expect(() => calculateLeanBulkMacros({
      calories: 2_800,
      weightKg: 80,
      proteinGPerKg: 1.5,
      fatGPerKg: 0.8
    })).toThrow("Bielkoviny musia byť v povolenom rozsahu.");
  });
});

describe("distributeWeeklyCalories", () => {
  it("preserves the weekly average while putting more calories on training days", () => {
    expect(distributeWeeklyCalories(2_800, DEFAULT_TRAINING_DAYS, 200)).toEqual({
      averageCalories: 2_793,
      trainingCalories: 2_850,
      restCalories: 2_650,
      trainingDaysPerWeek: 5
    });
  });
});

describe("resolveDayType", () => {
  it("uses the enabled training-day schedule", () => {
    expect(resolveDayType("2026-06-19", DEFAULT_TRAINING_DAYS)).toBe("training");
    expect(resolveDayType("2026-06-18", DEFAULT_TRAINING_DAYS)).toBe("rest");
  });

  it("gives an explicit override precedence over the schedule", () => {
    expect(resolveDayType("2026-06-19", DEFAULT_TRAINING_DAYS, "rest")).toBe("rest");
  });

  it("rejects an invalid local date through the strict date helper", () => {
    expect(() =>
      resolveDayType("2026-02-30" as LocalDate, DEFAULT_TRAINING_DAYS)
    ).toThrow(
      'Invalid local date "2026-02-30": expected a real calendar date in YYYY-MM-DD format'
    );
  });
});
