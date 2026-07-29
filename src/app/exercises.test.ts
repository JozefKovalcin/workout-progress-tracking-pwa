import { describe, expect, it } from "vitest";
import type { Exercise } from "../domain/types";
import {
  exerciseMatchesSearch,
  sortExercisesByGroupAndName
} from "./exercises";

const exercise = (
  id: string,
  name: string,
  muscleGroup: string
): Exercise => ({
  id,
  name,
  muscleGroup,
  repMin: 6,
  repMax: 12,
  isMain: true
});

describe("exercise list helpers", () => {
  const exercises = [
    exercise("machine", "Machine press", "Hrudník"),
    exercise("row", "Chest-supported row", "Chrbát"),
    exercise("incline", "Incline press", "Hrudník")
  ];

  it("sorts by muscle group and then alphabetically by exercise name", () => {
    expect(
      sortExercisesByGroupAndName(exercises).map((item) => item.id)
    ).toEqual(["incline", "machine", "row"]);
  });

  it("searches both exercise names and muscle groups", () => {
    expect(
      exercises.filter((item) => exerciseMatchesSearch(item, "hrudník"))
        .map((item) => item.id)
    ).toEqual(["machine", "incline"]);
    expect(exerciseMatchesSearch(exercises[1], "supported")).toBe(true);
  });
});
