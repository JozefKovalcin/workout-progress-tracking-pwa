import { useState, type ChangeEvent } from "react";
import {
  formatDisplayDate,
  isLocalDate,
  weekdayIso
} from "../../domain/date";
import { resolveDayType } from "../../domain/macros";
import type {
  Exercise,
  LocalDate,
  TrainingDayPlan
} from "../../domain/types";
import type { TrackerDataSource, TrackerSnapshot } from "../../data/trackerData";
import { TopSetForm } from "../components/TopSetForm";
import {
  exerciseMatchesSearch,
  sortExercisesByGroupAndName
} from "../exercises";
import { SyncBadge } from "../ui/SyncBadge";

interface TrainingScreenProps {
  snapshot: TrackerSnapshot;
  data: TrackerDataSource;
  uid: string;
  today: LocalDate;
  selectedDate: LocalDate;
  onDateChange(value: LocalDate): void;
  onSwitchDayToTraining(value: LocalDate): void;
}

function activeMainExercise(exercise: Exercise | undefined): exercise is Exercise {
  return Boolean(exercise && !exercise.archivedAtMs && exercise.isMain);
}

function exercisesForPlan(plan: TrainingDayPlan | undefined, exercises: Exercise[]) {
  const byId = new Map(exercises.map((exercise) => [exercise.id, exercise]));
  const selected: Exercise[] = [];
  const selectedIds = new Set<string>();

  for (const id of plan?.exerciseIds ?? []) {
    const exercise = byId.get(id);
    if (activeMainExercise(exercise)) {
      selected.push(exercise);
      selectedIds.add(exercise.id);
    }
  }

  const categories = new Set(plan?.categoryNames ?? []);
  for (const exercise of exercises) {
    if (
      activeMainExercise(exercise) &&
      categories.has(exercise.muscleGroup) &&
      !selectedIds.has(exercise.id)
    ) {
      selected.push(exercise);
      selectedIds.add(exercise.id);
    }
  }

  return sortExercisesByGroupAndName(selected);
}

function groupExercises(exercises: Exercise[]) {
  const groups = new Map<string, Exercise[]>();

  for (const exercise of exercises) {
    const group = groups.get(exercise.muscleGroup) ?? [];
    group.push(exercise);
    groups.set(exercise.muscleGroup, group);
  }

  return [...groups.entries()];
}

function exerciseCountLabel(count: number) {
  if (count === 1) return "1 cvik";
  if (count >= 2 && count <= 4) return `${count} cviky`;
  return `${count} cvikov`;
}

export function TrainingScreen({
  snapshot,
  data,
  uid,
  today,
  selectedDate,
  onDateChange,
  onSwitchDayToTraining
}: TrainingScreenProps) {
  const [dateError, setDateError] = useState("");
  const [exerciseSearch, setExerciseSearch] = useState("");
  const plan = snapshot.trainingDays.find((item) => item.weekday === weekdayIso(selectedDate));
  const entry = snapshot.dailyEntries.find((item) => item.date === selectedDate);
  const type = resolveDayType(selectedDate, snapshot.trainingDays, entry?.dayTypeOverride);
  const plannedExercises = exercisesForPlan(plan, snapshot.exercises);
  const activeExercises = sortExercisesByGroupAndName(
    snapshot.exercises.filter(activeMainExercise)
  );
  const hasSearch = exerciseSearch.trim().length > 0;
  const visibleExercises = hasSearch
    ? activeExercises.filter((exercise) =>
        exerciseMatchesSearch(exercise, exerciseSearch)
      )
    : plannedExercises;
  const exerciseGroups = groupExercises(visibleExercises);
  const categoryNames = plan?.categoryNames ?? [];
  const updateDate = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    if (!isLocalDate(value) || value > today) {
      setDateError("Vyber platný dátum najneskôr dnes.");
      return;
    }
    setDateError("");
    onDateChange(value);
  };

  return (
    <div className="screen">
      <header className="screen-header"><div><p className="eyebrow">{formatDisplayDate(selectedDate)}</p><h1>Tréning</h1></div><SyncBadge /></header>
      <section className="panel training-date-panel">
        <label>Dátum tréningu
          <input
            aria-label="Dátum tréningu"
            type="date"
            value={selectedDate}
            min={snapshot.profile?.startDate}
            max={today}
            onChange={updateDate}
          />
        </label>
        <div>
          <small>{plan?.label ?? "Bez plánu"}</small>
          <strong>{formatDisplayDate(selectedDate)}</strong>
          {categoryNames.length > 0 && <span>Kategórie: {categoryNames.join(", ")}</span>}
        </div>
        {selectedDate !== today && <button className="text-button" type="button" onClick={() => onDateChange(today)}>Späť na dnešok</button>}
        {dateError && <p className="error" role="alert">{dateError}</p>}
      </section>
      {type === "rest" ? (
        <section className="panel empty-state"><h2>Tento deň je podľa plánu voľno.</h2><p>Regenerácia je súčasť progresu. Ak si v tento deň trénoval, prepni typ dňa.</p><button className="primary" onClick={() => onSwitchDayToTraining(selectedDate)}>Prepnúť deň na tréning</button></section>
      ) : (
        <>
          <section className="panel exercise-finder">
            <label htmlFor="exercise-search">Rýchlo nájsť cvik</label>
            <input
              id="exercise-search"
              type="search"
              placeholder="Názov cviku alebo partia"
              value={exerciseSearch}
              onChange={(event) => setExerciseSearch(event.target.value)}
            />
            <small>
              {hasSearch
                ? `Výsledky zo všetkých aktívnych hlavných cvikov: ${visibleExercises.length}`
                : "Plánované cviky sú zoradené podľa partie a potom abecedne."}
            </small>
          </section>
          <div className="exercise-groups">
            {visibleExercises.length === 0 && (
              <section className="panel">
                <p>
                  {hasSearch
                    ? "Žiadny aktívny cvik nezodpovedá vyhľadávaniu."
                    : "Pre tento deň nie sú priradené hlavné cviky ani kategórie."}
                </p>
              </section>
            )}
            {exerciseGroups.map(([muscleGroup, exercises]) => (
              <section className="exercise-group" key={muscleGroup}>
                <div className="exercise-group-heading">
                  <h2>{muscleGroup}</h2>
                  <span>{exerciseCountLabel(exercises.length)}</span>
                </div>
                <div className="exercise-list">
                  {exercises.map((exercise) => (
                    <TopSetForm
                      key={`${selectedDate}-${exercise.id}`}
                      exercise={exercise}
                      date={selectedDate}
                      sets={snapshot.topSets}
                      save={(value) => data.saveTopSet(uid, value)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
