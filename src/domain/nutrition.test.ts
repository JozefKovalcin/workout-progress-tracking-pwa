import { describe, expect, it } from "vitest";
import { CALIBRATION_PROFILE } from "./defaults";
import { estimateInitialTdee, estimateRmr } from "./nutrition";
import type { TrackerProfile } from "./types";

function profile(
  nutrition: NonNullable<TrackerProfile["nutrition"]>
): TrackerProfile {
  return { ...CALIBRATION_PROFILE, startingWeightKg: 81.4, nutrition };
}

const preferences = {
  phase: "lean_bulk" as const,
  experience: "advanced" as const,
  activityFactor: 1.55,
  proteinGPerKg: 1.8,
  fatGPerKg: 0.8,
  trainingDayPremiumKcal: 200
};

describe("resting-energy estimates", () => {
  it("prefers a valid measured RMR", () => {
    expect(estimateRmr(profile({ ...preferences, measuredRmrKcal: 1_900, bodyFatPercent: 20 })))
      .toEqual({ kcal: 1_900, method: "measured", confidence: "high" });
  });

  it("uses Cunningham when body fat is available", () => {
    expect(estimateRmr(profile({ ...preferences, bodyFatPercent: 20 })))
      .toEqual({ kcal: 1_933, method: "cunningham", confidence: "medium" });
  });

  it("falls back to Mifflin-St Jeor and derives a conservative surplus", () => {
    const estimate = estimateInitialTdee(profile({
      ...preferences,
      ageYears: 30,
      heightCm: 180,
      sexForEquation: "male"
    }));
    expect(estimate).toMatchObject({
      kcal: 1_794,
      method: "mifflin_st_jeor",
      tdeeKcal: 2_781,
      leanBulkAverageCalories: 2_925,
      surplusPercent: 5
    });
  });

  it("returns no estimate when equation inputs are incomplete", () => {
    expect(estimateInitialTdee(profile(preferences))).toBeNull();
  });
});
