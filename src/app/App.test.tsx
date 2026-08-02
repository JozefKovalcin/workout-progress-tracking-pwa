/// <reference types="@testing-library/jest-dom" />

import { addDays } from "date-fns";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculateMacros } from "../domain/macros";
import { buildEvaluationMetrics } from "../domain/analytics";
import { fromLocalDate, toLocalDate } from "../domain/date";
import type {
  DailyEntry,
  LocalDate,
  TargetPeriod,
  TopSet,
  TrainingDayPlan
} from "../domain/types";
import { makeTopSet } from "../test/fixtures";
import type {
  StoredRecommendation,
  TrackerDataSource,
  TrackerSnapshot
} from "../data/trackerData";
import { App } from "./App";
import {
  currentRecommendationId,
  deriveRecommendationStart,
  evaluateCurrentRecommendation
} from "./recommendationFlow";

const demoMock = vi.hoisted(() => ({
  source: null as TrackerDataSource | null
}));
const cloudMock = vi.hoisted(() => ({
  source: null as TrackerDataSource | null,
  authCallback: null as ((user: { uid: string } | null) => void) | null,
  signIn: vi.fn().mockResolvedValue(undefined)
}));

vi.mock("../data/demoData", () => ({
  createDemoTrackerData: () => demoMock.source
}));
vi.mock("../data/firebaseAuth", () => ({
  signInWithGoogle: () => cloudMock.signIn()
}));
vi.mock("../data/trackerData", () => ({
  get cloudTrackerData() {
    return cloudMock.source;
  },
  subscribeUser: (callback: (user: { uid: string } | null) => void) => {
    cloudMock.authCallback = callback;
    return vi.fn();
  },
  signOutCurrentUser: vi.fn().mockResolvedValue(undefined)
}));

const profile = {
  startDate: "2026-06-19" as LocalDate,
  startingWeightKg: 81.4,
  trainingCalories: 2900,
  restCalories: 2700,
  proteinGrams: 180,
  fatGrams: 50,
  targetGainMinPct: 0.2,
  targetGainMaxPct: 0.35
};

const initialTarget: TargetPeriod = {
  id: profile.startDate,
  effectiveDate: profile.startDate,
  training: calculateMacros(2900, 180, 50),
  rest: calculateMacros(2700, 180, 50),
  reason: "Initial",
  createdAtMs: 1
};

const recommendationAudit = {
  schemaVersion: 2 as const,
  engineVersion: "2.0.0",
  configVersion: "lean-bulk-2026-08",
  generatedAtMs: 1,
  dataQuality: {
    level: "high" as const,
    score: 100,
    messages: ["Dostatok dát."]
  },
  isProvisional: false
};

function recommendationEntries(): DailyEntry[] {
  return Array.from({ length: 6 }, (_, index) => ({
    date: toLocalDate(addDays(fromLocalDate(profile.startDate), index)),
    weightKg: 81.4,
    waistCm: 82,
    calories: 2700,
    sleepScore: 8,
    readinessScore: 8,
    trainingQualityScore: 8,
    dayTypeOverride: "rest",
    updatedAtMs: index + 1
  }));
}

const topSets: TopSet[] = [
  {
    id: "2026-06-20__rdl",
    date: "2026-06-20",
    exerciseId: "rdl",
    weightKg: 100,
    reps: 8,
    rir: 1,
    estimated1RmKg: 126.67,
    updatedAtMs: 1
  },
  {
    id: "2026-07-02__rdl",
    date: "2026-07-02",
    exerciseId: "rdl",
    weightKg: 100,
    reps: 8,
    rir: 1,
    estimated1RmKg: 126.67,
    updatedAtMs: 2
  }
];

function makeSnapshot(overrides: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    profile,
    dailyEntries: [],
    exercises: [],
    trainingDays: [],
    topSets: [],
    targets: [initialTarget],
    recommendations: [],
    ...overrides
  };
}

function makeDataSource(
  snapshot: TrackerSnapshot = makeSnapshot(),
  seedIfNeeded: TrackerDataSource["seedIfNeeded"] = vi.fn().mockResolvedValue(undefined)
): TrackerDataSource {
  return {
    seedIfNeeded,
    subscribeTracker: vi.fn((_uid, cb) => {
      cb(snapshot);
      return vi.fn();
    }),
    saveDailyEntry: vi.fn().mockResolvedValue(undefined),
    saveTopSet: vi.fn().mockResolvedValue(undefined),
    saveExercise: vi.fn().mockResolvedValue(undefined),
    saveTrainingDay: vi.fn().mockResolvedValue(undefined),
    saveProfile: vi.fn().mockResolvedValue(undefined),
    decideRecommendation: vi.fn().mockResolvedValue(undefined),
    exportAll: vi.fn().mockResolvedValue({})
  };
}

function pendingSnapshot(overrides: Partial<TrackerSnapshot> = {}) {
  return makeSnapshot({
    dailyEntries: recommendationEntries(),
    topSets,
    ...overrides
  });
}

describe("recommendation flow helpers", () => {
  it("uses active target dates and rejected decision dates as rolling-window markers", () => {
    const futureTarget = { ...initialTarget, id: "2026-07-06", effectiveDate: "2026-07-06" as LocalDate };
    const rejected = {
      ...recommendationAudit,
      id: "2026-07-02",
      windowStart: "2026-06-19",
      windowEnd: "2026-07-02",
      status: "rejected",
      action: "none",
      calorieDeltaTraining: 0,
      calorieDeltaRest: 0,
      confidence: "high",
      reasonCodes: [],
      missingData: [],
      metrics: {
        weightEntries: 6,
        calorieDays: 6,
        waistEntries: 6,
        observationSpanDays: 14,
        averageCalories: 2700,
        averageWeightKg: 81.4,
        calorieMeanAbsoluteErrorPct: 0,
        weeklyWeightChangePct: 0,
        weeklyWeightChangeKg: 0,
        weeklyWaistChangeCm: 0,
        performancePercent: 0,
        repeatedExerciseDecline: false,
        averageSleep: 8,
        averageReadiness: 8,
        averageTrainingQuality: 8
      },
      decidedAtMs: fromLocalDate("2026-07-03").valueOf()
    } satisfies StoredRecommendation;

    expect(deriveRecommendationStart(profile, [initialTarget, futureTarget], [], "2026-07-05"))
      .toBe("2026-06-19");
    expect(deriveRecommendationStart(profile, [initialTarget, futureTarget], [], "2026-07-06"))
      .toBe("2026-07-06");
    expect(deriveRecommendationStart(profile, [initialTarget], [rejected], "2026-07-03"))
      .toBe("2026-07-03");
  });

  it("evaluates all values recorded so far without waiting for a calendar deadline", () => {
    const evaluation = evaluateCurrentRecommendation(pendingSnapshot(), "2026-07-02");

    expect(evaluation).toMatchObject({
      id: "rolling-v2-2026-07-02",
      windowStart: "2026-06-19",
      windowEnd: "2026-07-02",
      entryDays: 6,
      metrics: {
        weightEntries: 6,
        calorieDays: 6,
        waistEntries: 6
      },
      result: { status: "pending", action: "increase_all" }
    });
  });

  it("ignores values before the latest target and after today", () => {
    const currentTarget = {
      ...initialTarget,
      id: "2026-06-22",
      effectiveDate: "2026-06-22" as LocalDate
    };
    const futureEntry = {
      ...recommendationEntries()[0],
      date: "2026-07-03" as LocalDate,
      updatedAtMs: 99
    };
    const evaluation = evaluateCurrentRecommendation(
      pendingSnapshot({
        targets: [initialTarget, currentTarget],
        dailyEntries: [...recommendationEntries(), futureEntry]
      }),
      "2026-07-02"
    );

    expect(evaluation).toMatchObject({
      windowStart: "2026-06-22",
      windowEnd: "2026-07-02",
      entryDays: 3
    });
  });

  it("uses a stable rolling recommendation id for the current day", () => {
    expect(currentRecommendationId("2026-07-02")).toBe("rolling-v2-2026-07-02");
  });

  it("caps the observation window at the latest 28 calendar days", () => {
    const evaluation = evaluateCurrentRecommendation(
      makeSnapshot({
        dailyEntries: [
          { date: "2026-06-25", weightKg: 80, updatedAtMs: 1 },
          { date: "2026-07-04", weightKg: 81, updatedAtMs: 2 },
          { date: "2026-07-31", weightKg: 82, updatedAtMs: 3 }
        ]
      }),
      "2026-07-31"
    );

    expect(evaluation).toMatchObject({ windowStart: "2026-07-04", entryDays: 2 });
  });
});

describe("App demo mode", () => {
  beforeEach(() => {
    localStorage.clear();
    demoMock.source = makeDataSource();
  });

  it("renders the navigation and Today screen", async () => {
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    expect(await screen.findByRole("heading", { name: "Dnes" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Dnes" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Tréning" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Progress" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Nastavenia" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Otvoriť profil" })).toBeVisible();
  });

  it("saves the energy profile without silently replacing calorie targets", async () => {
    const data = makeDataSource();
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Otvoriť profil" }));
    fireEvent.click(screen.getByRole("button", { name: "Uložiť profil" }));

    await waitFor(() => expect(data.saveProfile).toHaveBeenCalledOnce());
    expect(vi.mocked(data.saveProfile).mock.calls[0][1]).toMatchObject({
      schemaVersion: 2,
      targetGainMinPct: 0.05,
      targetGainMaxPct: 0.25,
      nutrition: expect.objectContaining({
        phase: "lean_bulk",
        setupCompletedAtMs: expect.any(Number)
      })
    });
    expect(vi.mocked(data.saveProfile).mock.calls[0][1]).not.toHaveProperty("evaluationDays");
    expect(vi.mocked(data.saveProfile).mock.calls[0][2]).toBeUndefined();
  });

  it("previews and explicitly applies an initial TDEE target", async () => {
    const data = makeDataSource();
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Otvoriť profil" }));
    fireEvent.change(screen.getByLabelText("Pohlavie pre rovnicu"), { target: { value: "male" } });
    fireEvent.change(screen.getByLabelText("Vek"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Výška"), { target: { value: "180" } });

    expect(screen.getByText(/Počiatočný odhad:/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: /Použiť odhad/ }));
    fireEvent.click(screen.getByRole("button", { name: "Uložiť profil" }));

    await waitFor(() => expect(data.saveProfile).toHaveBeenCalledOnce());
    expect(vi.mocked(data.saveProfile).mock.calls[0][2]).toMatchObject({
      effectiveDate: "2026-06-20",
      source: "initial",
      engineVersion: "2.0.0",
      configVersion: "lean-bulk-2026-08"
    });
  });

  it("shows saving progress and confirms a saved daily entry", async () => {
    let resolveSave = () => {};
    const data = makeDataSource();
    vi.mocked(data.saveDailyEntry).mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveSave = resolve;
      })
    );
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.change(await screen.findByLabelText("Hmotnosť (kg)"), {
      target: { value: "81.4" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložiť deň" }));

    expect(screen.getByRole("button", { name: "Ukladám…" })).toBeDisabled();

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });

    expect(await screen.findByText("Deň uložený.")).toBeVisible();
  });

  it("saves all daily score fields together", async () => {
    const data = makeDataSource();
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.change(await screen.findByLabelText("Hmotnosť (kg)"), {
      target: { value: "80.4" }
    });
    fireEvent.change(screen.getByLabelText("Pás (cm)"), {
      target: { value: "82" }
    });
    fireEvent.change(screen.getByLabelText("Kalórie"), {
      target: { value: "2900" }
    });
    fireEvent.change(screen.getByLabelText("Spánok 1–10"), {
      target: { value: "8" }
    });
    fireEvent.change(screen.getByLabelText("Pripravenosť 1–10"), {
      target: { value: "10" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Prepnúť na tréning" }));
    fireEvent.change(screen.getByLabelText("Kvalita tréningu 1–10"), {
      target: { value: "8" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložiť deň" }));

    await waitFor(() => expect(data.saveDailyEntry).toHaveBeenCalledOnce());
    expect(data.saveDailyEntry).toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({
        date: "2026-06-19",
        dayTypeOverride: "training",
        weightKg: 80.4,
        waistCm: 82,
        calories: 2900,
        sleepScore: 8,
        readinessScore: 10,
        trainingQualityScore: 8
      })
    );
  });

  it("shows the rolling recommendation data summary and copies previous day calories", async () => {
    const data = makeDataSource(makeSnapshot({
      dailyEntries: [
        {
          date: "2026-06-19",
          dayTypeOverride: "training",
          weightKg: 81.4,
          calories: 2750,
          trainingQualityScore: 8,
          updatedAtMs: 1
        }
      ],
      trainingDays: [{
        weekday: 5,
        label: "Pump",
        enabled: true,
        exerciseIds: []
      }]
    }));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 20)} />);

    expect(await screen.findByText("Dáta pre odporúčanie")).toBeVisible();
    expect(within(screen.getByLabelText("Dáta pre odporúčanie")).getByText("Pás")).toBeVisible();
    expect(screen.getByText("1 deň")).toBeVisible();
    expect(screen.getAllByText(/19\/06\/2026/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Kopírovať včerajšie kalórie" }));

    expect(screen.getByLabelText("Kalórie")).toHaveValue(2750);
  });

  it("saves two working sets and shows their average e1RM", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: ["bench"]
      }]
    }));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);
    expect(document.querySelectorAll(".working-sets .working-set")).toHaveLength(2);
    fireEvent.change(await screen.findByLabelText("Séria 1 kg"), {
      target: { value: "100" }
    });
    fireEvent.change(screen.getByLabelText("Séria 1 opakovania"), {
      target: { value: "6" }
    });
    fireEvent.change(screen.getByLabelText("Séria 1 RIR"), {
      target: { value: "2" }
    });
    fireEvent.change(screen.getByLabelText("Séria 2 kg"), {
      target: { value: "90" }
    });
    fireEvent.change(screen.getByLabelText("Séria 2 opakovania"), {
      target: { value: "10" }
    });
    fireEvent.change(screen.getByLabelText("Séria 2 RIR"), {
      target: { value: "1" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložiť 2 série" }));

    await waitFor(() => expect(data.saveTopSet).toHaveBeenCalledOnce());
    expect(data.saveTopSet).toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({
        weightKg: 100,
        reps: 6,
        rir: 2,
        sets: [
          expect.objectContaining({ weightKg: 100, reps: 6, rir: 2 }),
          expect.objectContaining({ weightKg: 90, reps: 10, rir: 1 })
        ]
      })
    );
    expect(await screen.findByText(/Priemerné e1RM 120\.0 kg/)).toBeVisible();
    expect(screen.getByText("Tréning uložený.")).toBeVisible();
  });

  it("saves a top set for a selected previous training date", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: ["bench"]
      }]
    }));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 20)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);
    fireEvent.change(await screen.findByLabelText("Dátum tréningu"), {
      target: { value: "2026-06-19" }
    });
    expect((await screen.findAllByText("19/06/2026")).length).toBeGreaterThan(0);
    fireEvent.change(await screen.findByLabelText("Séria 1 kg"), {
      target: { value: "100" }
    });
    fireEvent.change(screen.getByLabelText("Séria 1 opakovania"), {
      target: { value: "6" }
    });
    fireEvent.change(screen.getByLabelText("Séria 1 RIR"), {
      target: { value: "2" }
    });
    fireEvent.change(screen.getByLabelText("Séria 2 kg"), {
      target: { value: "90" }
    });
    fireEvent.change(screen.getByLabelText("Séria 2 opakovania"), {
      target: { value: "10" }
    });
    fireEvent.change(screen.getByLabelText("Séria 2 RIR"), {
      target: { value: "1" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložiť 2 série" }));

    await waitFor(() => expect(data.saveTopSet).toHaveBeenCalledOnce());
    expect(data.saveTopSet).toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({
        id: "2026-06-19__bench",
        date: "2026-06-19",
        exerciseId: "bench"
      })
    );
  });

  it("includes exercises from a training day category in the training screen", async () => {
    const categoryDay = {
      weekday: 5,
      label: "Push",
      enabled: true,
      exerciseIds: [],
      categoryNames: ["Hrudník"]
    } as TrainingDayPlan;
    demoMock.source = makeDataSource(makeSnapshot({
      exercises: [
        {
          id: "bench",
          name: "Bench press",
          muscleGroup: "Hrudník",
          repMin: 6,
          repMax: 10,
          isMain: true
        },
        {
          id: "row",
          name: "Chest-supported row",
          muscleGroup: "Chrbát",
          repMin: 8,
          repMax: 12,
          isMain: true
        }
      ],
      trainingDays: [categoryDay]
    }));
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);

    expect(await screen.findByText("Bench press")).toBeVisible();
    expect(screen.queryByText("Chest-supported row")).not.toBeInTheDocument();
  });

  it("groups planned exercises by muscle and sorts each group alphabetically", async () => {
    demoMock.source = makeDataSource(makeSnapshot({
      exercises: [
        {
          id: "machine",
          name: "Machine press",
          muscleGroup: "Hrudník",
          repMin: 8,
          repMax: 12,
          isMain: true
        },
        {
          id: "row",
          name: "Chest-supported row",
          muscleGroup: "Chrbát",
          repMin: 8,
          repMax: 12,
          isMain: true
        },
        {
          id: "incline",
          name: "Incline press",
          muscleGroup: "Hrudník",
          repMin: 6,
          repMax: 10,
          isMain: true
        }
      ],
      trainingDays: [{
        weekday: 5,
        label: "Full body",
        enabled: true,
        exerciseIds: ["machine", "incline", "row"]
      }]
    }));
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);

    const groups = document.querySelector(".exercise-groups");
    expect(groups).toBeInTheDocument();
    expect(
      within(groups as HTMLElement)
        .getAllByRole("heading")
        .map((heading) => heading.textContent)
    ).toEqual([
      "Hrudník",
      "Incline press",
      "Machine press",
      "Chrbát",
      "Chest-supported row"
    ]);
  });

  it("finds an unplanned exercise by name or muscle group", async () => {
    demoMock.source = makeDataSource(makeSnapshot({
      exercises: [
        {
          id: "bench",
          name: "Bench press",
          muscleGroup: "Hrudník",
          repMin: 6,
          repMax: 10,
          isMain: true
        },
        {
          id: "row",
          name: "Chest-supported row",
          muscleGroup: "Chrbát",
          repMin: 8,
          repMax: 12,
          isMain: true
        }
      ],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: ["bench"]
      }]
    }));
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);
    expect(screen.queryByText("Chest-supported row")).not.toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText("Rýchlo nájsť cvik"), {
      target: { value: "chrbát" }
    });

    expect(await screen.findByText("Chest-supported row")).toBeVisible();
    expect(screen.queryByText("Bench press")).not.toBeInTheDocument();
  });

  it("assigns exercise categories to a training day in settings", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [
        {
          id: "bench",
          name: "Bench press",
          muscleGroup: "Hrudník",
          repMin: 6,
          repMax: 10,
          isMain: true
        },
        {
          id: "pushdown",
          name: "Triceps pushdown",
          muscleGroup: "Triceps",
          repMin: 10,
          repMax: 15,
          isMain: true
        }
      ],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: [],
        categoryNames: []
      } as TrainingDayPlan]
    }));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Nastavenia" }))[0]);
    fireEvent.click(await screen.findByText("5. Push"));
    fireEvent.click(await screen.findByLabelText("Kategória Hrudník"));

    expect(data.saveTrainingDay).toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({
        weekday: 5,
        categoryNames: ["Hrudník"]
      })
    );
  });

  it("repeats the previous top set and shows live training feedback", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: ["bench"]
      }],
      topSets: [
        makeTopSet({
          id: "previous",
          date: "2026-06-12",
          exerciseId: "bench",
          sets: [
            { weightKg: 100, reps: 6, rir: 2, estimated1RmKg: 120 },
            { weightKg: 90, reps: 10, rir: 1, estimated1RmKg: 120 }
          ]
        })
      ]
    }));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Opakovať minule" }));

    expect(screen.getByLabelText("Séria 1 kg")).toHaveValue(100);
    expect(screen.getByLabelText("Séria 2 opakovania")).toHaveValue(10);
    expect(screen.getByText(/Live e1RM 120\.0 kg/)).toBeVisible();
    expect(screen.getByText("Stabilné")).toBeVisible();
  });

  it("shows a training save error and unlocks the two-set button", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: ["bench"]
      }]
    }));
    vi.mocked(data.saveTopSet).mockRejectedValue(new Error("Cloud je nedostupný."));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);
    for (const [label, value] of [
      ["Séria 1 kg", "100"],
      ["Séria 1 opakovania", "6"],
      ["Séria 1 RIR", "2"],
      ["Séria 2 kg", "90"],
      ["Séria 2 opakovania", "10"],
      ["Séria 2 RIR", "1"]
    ]) {
      fireEvent.change(await screen.findByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Uložiť 2 série" }));

    expect(await screen.findByText("Uloženie tréningu zlyhalo: Cloud je nedostupný.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Uložiť 2 série" })).toBeEnabled();
  });

  it("does not treat a blank RIR as zero", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      trainingDays: [{
        weekday: 5,
        label: "Push",
        enabled: true,
        exerciseIds: ["bench"]
      }]
    }));
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Tréning" }))[0]);
    for (const [label, value] of [
      ["Séria 1 kg", "100"],
      ["Séria 1 opakovania", "6"],
      ["Séria 2 kg", "90"],
      ["Séria 2 opakovania", "10"],
      ["Séria 2 RIR", "1"]
    ]) {
      fireEvent.change(await screen.findByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Uložiť 2 série" }));

    expect(await screen.findByText(/Séria 1: RIR musí byť 0–10\./)).toBeVisible();
    expect(data.saveTopSet).not.toHaveBeenCalled();
  });

  it("shows selectable weight, waist, calorie and exercise-strength charts", async () => {
    demoMock.source = makeDataSource(makeSnapshot({
      dailyEntries: [
        { date: "2026-06-14", weightKg: 79, waistCm: 81.5, calories: 2750, updatedAtMs: 1 },
        { date: "2026-06-15", weightKg: 80, waistCm: 82, calories: 2800, updatedAtMs: 2 },
        { date: "2026-06-20", weightKg: 81, waistCm: 82.5, calories: 2900, updatedAtMs: 3 }
      ],
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      topSets: [
        makeTopSet({ id: "old", date: "2026-06-14", exerciseId: "bench", estimated1RmKg: 100 }),
        makeTopSet({
          id: "new",
          date: "2026-06-20",
          exerciseId: "bench",
          sets: [
            { weightKg: 100, reps: 6, rir: 2, estimated1RmKg: 120 },
            { weightKg: 90, reps: 10, rir: 1, estimated1RmKg: 120 }
          ]
        })
      ]
    }));
    render(<App initialMode="demo" now={new Date(2026, 5, 20)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Progress" }))[0]);

    expect(await screen.findByRole("button", { name: "7 dní" })).toBeVisible();
    expect(screen.getByRole("button", { name: "30 dní" })).toBeVisible();
    expect(screen.getByRole("button", { name: "90 dní" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Všetko" })).toBeVisible();
    expect(screen.getByLabelText("Cvik pre graf sily")).toHaveValue("bench");
    expect(screen.getByRole("img", { name: "Graf hmotnosti" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Graf pásu" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Graf kalórií" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Graf sily Bench press" })).toBeVisible();
    const chartGrid = document.querySelector(".chart-grid");
    expect(chartGrid).toBeInTheDocument();
    expect(within(chartGrid as HTMLElement).getAllByRole("img")).toHaveLength(4);
    expect(within(chartGrid as HTMLElement).getAllByText("Dátum").length).toBeGreaterThan(0);
    expect(within(chartGrid as HTMLElement).getByText("Hmotnosť (kg)")).toBeVisible();
    const weightPoints = screen.getByRole("img", { name: "Graf hmotnosti" }).querySelectorAll("circle");
    expect(Number(weightPoints[1].getAttribute("cx"))).toBeLessThan(200);
  });

  it("shows progress KPIs and selected chart point details", async () => {
    demoMock.source = makeDataSource(makeSnapshot({
      dailyEntries: [
        { date: "2026-06-14", weightKg: 79, waistCm: 81.5, calories: 2750, updatedAtMs: 1 },
        { date: "2026-06-15", weightKg: 80, waistCm: 82, calories: 2800, updatedAtMs: 2 },
        { date: "2026-06-20", weightKg: 81, waistCm: 82.5, calories: 2900, updatedAtMs: 3 }
      ],
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }],
      topSets: [
        makeTopSet({ id: "old", date: "2026-06-14", exerciseId: "bench", estimated1RmKg: 100 }),
        makeTopSet({
          id: "new",
          date: "2026-06-20",
          exerciseId: "bench",
          sets: [
            { weightKg: 100, reps: 6, rir: 2, estimated1RmKg: 120 },
            { weightKg: 90, reps: 10, rir: 1, estimated1RmKg: 120 }
          ]
        })
      ]
    }));
    render(<App initialMode="demo" now={new Date(2026, 5, 20)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Progress" }))[0]);

    expect(await screen.findByText("Trend hmotnosti")).toBeVisible();
    expect(screen.getAllByText("7-dňový priemer").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /Hmotnosť bod/ })[0]);
    expect(screen.getAllByText(/Vybraný bod/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("14/06/2026").length).toBeGreaterThan(0);
  });

  it("labels every recorded chart date and drops a selection outside the range", async () => {
    demoMock.source = makeDataSource(makeSnapshot({
      dailyEntries: [
        { date: "2026-06-01", weightKg: 78, updatedAtMs: 1 },
        { date: "2026-06-14", weightKg: 79, updatedAtMs: 2 },
        { date: "2026-06-20", weightKg: 81, updatedAtMs: 3 }
      ]
    }));
    render(<App initialMode="demo" now={new Date(2026, 5, 20)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Progress" }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "30 dní" }));

    const oldPoint = screen.getByRole("button", {
      name: "Hmotnosť bod 01/06/2026"
    });
    expect(oldPoint).toHaveTextContent("01/06/2026");
    fireEvent.click(oldPoint);

    const weightCard = screen
      .getByRole("img", { name: "Graf hmotnosti" })
      .closest(".chart-card");
    expect(weightCard).toBeInTheDocument();
    expect(within(weightCard as HTMLElement).getByText(/Vybraný bod/))
      .toHaveTextContent("01/06/2026");

    fireEvent.click(screen.getByRole("button", { name: "7 dní" }));

    expect(within(weightCard as HTMLElement).getByText(/Vybraný bod/))
      .toHaveTextContent("20/06/2026");
    expect(
      within(weightCard as HTMLElement).queryByText("01/06/2026")
    ).not.toBeInTheDocument();
  });

  it("shows app validation instead of silently blocking a decimal score", async () => {
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.change(await screen.findByLabelText("Spánok 1–10"), {
      target: { value: "7.5" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložiť deň" }));

    expect(
      await screen.findByText("Spánok musí byť na škále 1–10.")
    ).toBeVisible();
  });

  it("shows a daily save error and unlocks the button", async () => {
    const data = makeDataSource();
    vi.mocked(data.saveDailyEntry).mockRejectedValue(
      new Error("Missing or insufficient permissions.")
    );
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.change(await screen.findByLabelText("Hmotnosť (kg)"), {
      target: { value: "81.4" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložiť deň" }));

    expect(
      await screen.findByText("Uloženie zlyhalo: Missing or insufficient permissions.")
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Uložiť deň" })).toBeEnabled();
  });

  it("confirms destructive settings actions and imports demo JSON", async () => {
    const data = makeDataSource(makeSnapshot({
      exercises: [{
        id: "bench",
        name: "Bench press",
        muscleGroup: "Hrudník",
        repMin: 6,
        repMax: 10,
        isMain: true
      }]
    }));
    data.reset = vi.fn();
    data.importAll = vi.fn().mockResolvedValue(undefined);
    demoMock.source = data;
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Nastavenia" }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Archivovať" }));
    expect(data.saveExercise).not.toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({ archivedAtMs: expect.any(Number) })
    );

    fireEvent.click(screen.getByRole("button", { name: "Resetovať demo dáta" }));
    expect(data.reset).not.toHaveBeenCalled();

    const file = new File([JSON.stringify({
      profile,
      dailyEntries: [],
      exercises: [],
      trainingDays: [],
      topSets: [],
      targets: [initialTarget],
      recommendations: []
    })], "lean-bulk-export.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Importovať JSON"), {
      target: { files: [file] }
    });

    await waitFor(() => expect(data.importAll).toHaveBeenCalledOnce());
    expect(await screen.findByText("Import hotový.")).toBeVisible();
    confirm.mockRestore();
  });

  it("offers Accept as soon as the recorded values meet the safety minimum", async () => {
    demoMock.source = makeDataSource(pendingSnapshot());
    render(<App initialMode="demo" now={new Date(2026, 6, 2)} />);

    expect((await screen.findAllByText("Priebežné vyhodnotenie")).length).toBeGreaterThan(0);
    expect(await screen.findByRole("button", { name: "Prijať" })).toBeVisible();
    expect(screen.getByText(/Predbežné · kvalita dát medium/)).toBeVisible();
    expect(screen.getByText(/Adaptívny výdaj:/)).toBeVisible();
  });

  it("shows which additional data the rolling recommendation needs", async () => {
    demoMock.source = makeDataSource(pendingSnapshot({ dailyEntries: recommendationEntries().slice(0, 4), topSets: [] }));
    render(<App initialMode="demo" now={new Date(2026, 6, 3)} />);

    expect(await screen.findByText("Zatiaľ nemeníme ciele.")).toBeVisible();
    expect(
      screen.getByText(
        "Zapíš aspoň 6 vážení."
      )
    ).toBeVisible();
    expect(screen.getByText(/Použité záznamy:/))
      .toHaveTextContent("19/06/2026 – 03/07/2026");
    expect(screen.getByLabelText("Použité dáta odporúčania"))
      .toHaveTextContent("Dni4Váha4Kalórie4Pás4Výkonbez porovnania");
    expect(screen.queryByRole("button", { name: "Prijať" }))
      .not.toBeInTheDocument();
  });

  it("makes an accepted target effective tomorrow", async () => {
    const data = makeDataSource(pendingSnapshot());
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 6, 5)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Prijať" }));

    await waitFor(() => expect(data.decideRecommendation).toHaveBeenCalledOnce());
    const [, recommendation, target] = vi.mocked(data.decideRecommendation).mock.calls[0];
    expect(recommendation.id).toBe("rolling-v2-2026-07-05");
    expect(recommendation.windowEnd).toBe("2026-07-05");
    expect(recommendation.decidedAtMs).toBe(fromLocalDate("2026-07-05").valueOf());
    expect(target?.effectiveDate).toBe("2026-07-06");
  });

  it("locks both recommendation decisions after the first rapid click", async () => {
    let resolveDecision = () => {};
    const data = makeDataSource(pendingSnapshot());
    vi.mocked(data.decideRecommendation).mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveDecision = resolve;
      })
    );
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 6, 3)} />);

    const accept = await screen.findByRole("button", { name: "Prijať" });
    const reject = screen.getByRole("button", { name: "Odmietnuť" });
    fireEvent.click(accept);
    fireEvent.click(reject);

    expect(data.decideRecommendation).toHaveBeenCalledOnce();
    expect(accept).toBeDisabled();
    expect(reject).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ukladám…" })).toBeVisible();

    await act(async () => {
      resolveDecision();
      await Promise.resolve();
    });
  });

  it("unlocks recommendation decisions and shows an error after a failed save", async () => {
    const data = makeDataSource(pendingSnapshot());
    vi.mocked(data.decideRecommendation).mockRejectedValue(
      new Error("Rozhodnutie sa už ukladá.")
    );
    demoMock.source = data;
    render(<App initialMode="demo" now={new Date(2026, 6, 3)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Prijať" }));

    expect(await screen.findByText("Rozhodnutie sa už ukladá.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Prijať" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Odmietnuť" })).toBeEnabled();
  });

  it("keeps the accepted state before its future target starts without offering a new action", async () => {
    const pending = pendingSnapshot();
    const metrics = buildEvaluationMetrics(pending.dailyEntries, () => initialTarget.rest, {
      overallPercent: 0,
      comparableExercises: 1,
      items: [],
      repeatedDeclineExerciseIds: []
    });
    const accepted: StoredRecommendation = {
      ...recommendationAudit,
      id: "rolling-v2-2026-07-05",
      windowStart: "2026-06-19",
      windowEnd: "2026-07-05",
      metrics,
      status: "accepted",
      action: "increase_all",
      calorieDeltaTraining: 100,
      calorieDeltaRest: 100,
      confidence: "high",
      reasonCodes: ["STABLE_WEIGHT"],
      missingData: [],
      decidedAtMs: fromLocalDate("2026-07-05").valueOf()
    };
    const futureTarget = {
      ...initialTarget,
      id: "2026-07-06",
      effectiveDate: "2026-07-06" as LocalDate
    };
    demoMock.source = makeDataSource(pendingSnapshot({
      targets: [initialTarget, futureTarget],
      recommendations: [accepted]
    }));

    render(<App initialMode="demo" now={new Date(2026, 6, 5)} />);

    expect(await screen.findByText(/Odporúčanie prijaté/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Prijať" })).not.toBeInTheDocument();
  });

  it("does not subscribe when seed resolves after unmount", async () => {
    let resolveSeed = () => {};
    const seed = vi.fn(() => new Promise<void>((resolve) => {
      resolveSeed = resolve;
    }));
    const data = makeDataSource(makeSnapshot(), seed);
    demoMock.source = data;
    const view = render(<App initialMode="demo" now={new Date(2026, 5, 19)} />);

    view.unmount();
    await act(async () => {
      resolveSeed();
      await Promise.resolve();
    });

    expect(data.subscribeTracker).not.toHaveBeenCalled();
  });
});

describe("App cloud mode", () => {
  beforeEach(() => {
    localStorage.clear();
    cloudMock.source = null;
    cloudMock.authCallback = null;
    cloudMock.signIn.mockReset();
    cloudMock.signIn.mockResolvedValue(undefined);
  });

  it("offers Google sign-in immediately without waiting for an auth preload", () => {
    render(<App now={new Date(2026, 5, 20)} />);

    expect(
      screen.getByRole("button", { name: "Pokračovať cez Google" })
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Načítavam prihlásenie…" })
    ).not.toBeInTheDocument();
  });

  it("locks the Google button while popup authentication is running", async () => {
    let resolveSignIn = () => {};
    cloudMock.signIn.mockImplementation(() => new Promise<void>((resolve) => {
      resolveSignIn = resolve;
    }));

    render(<App now={new Date(2026, 5, 20)} />);

    fireEvent.click(await screen.findByRole("button", { name: "Pokračovať cez Google" }));

    expect(cloudMock.signIn).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Prihlasujem…" })).toBeDisabled();

    await act(async () => {
      resolveSignIn();
      await Promise.resolve();
    });
  });

  it("hides the previous user's snapshot while the next user is loading", async () => {
    let resolveUserBSeed = () => {};
    const userASnapshot = makeSnapshot({
      exercises: [{
        id: "user-a-only",
        name: "User A only exercise",
        muscleGroup: "Test",
        repMin: 6,
        repMax: 12,
        isMain: true
      }]
    });
    const data = makeDataSource(userASnapshot, vi.fn((uid: string) => {
      if (uid === "user-b") {
        return new Promise<void>((resolve) => {
          resolveUserBSeed = resolve;
        });
      }
      return Promise.resolve();
    }));
    cloudMock.source = data;

    render(<App initialMode="cloud" now={new Date(2026, 5, 19)} />);

    await waitFor(() => expect(cloudMock.authCallback).not.toBeNull());
    act(() => cloudMock.authCallback?.({ uid: "user-a" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Nastavenia" }))[0]);
    expect(await screen.findByDisplayValue("User A only exercise")).toBeVisible();

    act(() => cloudMock.authCallback?.({ uid: "user-b" }));

    const staleInput = screen.queryByDisplayValue("User A only exercise");
    if (staleInput) fireEvent.submit(staleInput.closest("form")!);

    expect(staleInput).not.toBeInTheDocument();
    expect(data.saveExercise).not.toHaveBeenCalledWith(
      "user-b",
      expect.objectContaining({ id: "user-a-only" })
    );

    await act(async () => {
      resolveUserBSeed();
      await Promise.resolve();
    });
  });
});
