import type { Exercise } from "../domain/types";

const slovakCollator = new Intl.Collator("sk", {
  sensitivity: "base",
  numeric: true
});

export function compareExercisesByGroupAndName(
  left: Exercise,
  right: Exercise
) {
  return (
    slovakCollator.compare(left.muscleGroup, right.muscleGroup) ||
    slovakCollator.compare(left.name, right.name)
  );
}

export function sortExercisesByGroupAndName(exercises: Exercise[]) {
  return [...exercises].sort(compareExercisesByGroupAndName);
}

export function exerciseMatchesSearch(exercise: Exercise, search: string) {
  const query = search.trim().toLocaleLowerCase("sk");
  if (!query) return true;

  return `${exercise.muscleGroup} ${exercise.name}`
    .toLocaleLowerCase("sk")
    .includes(query);
}
