import { expect, test } from "@playwright/test";

async function freezeDate(page: import("@playwright/test").Page, isoDate: string) {
  await page.addInitScript({
    content: `
      (() => {
        const fixedNow = new Date("${isoDate}T10:00:00.000Z").valueOf();
        const RealDate = Date;
        class FixedDate extends RealDate {
          constructor(...args) {
            if (args.length === 0) {
              super(fixedNow);
            } else {
              super(...args);
            }
          }

          static now() {
            return fixedNow;
          }
        }
        window.Date = FixedDate;
      })();
    `
  });
}

test("demo flow saves daily data, training, progress, and export", async ({ page }) => {
  const fillPageNumber = async (name: string | RegExp, value: string) => {
    await page.getByRole("spinbutton", { name }).fill(value);
  };

  await freezeDate(page, "2026-06-19");

  await page.goto("/");

  await page.getByRole("button", { name: "Lokálny demo režim" }).click();
  await expect(page.getByRole("heading", { name: "Dnes" })).toBeVisible();

  await fillPageNumber("Hmotnosť (kg)", "81.8");
  await fillPageNumber("Pás (cm)", "82");
  await fillPageNumber("Kalórie", "2850");
  await fillPageNumber("Spánok 1–10", "8");
  await fillPageNumber("Pripravenosť 1–10", "8");

  const trainingQuality = page.getByRole("spinbutton", { name: "Kvalita tréningu 1–10" });
  if (await trainingQuality.count()) {
    await trainingQuality.fill("8");
  }

  await page.getByRole("button", { name: "Uložiť deň" }).click();
  await expect(page.getByText("Deň uložený.")).toBeVisible();

  await page.getByRole("button", { name: "Tréning" }).first().click();
  const switchToTraining = page.getByRole("button", { name: "Prepnúť dnešok na tréning" });
  if (await switchToTraining.count()) {
    await switchToTraining.click();
  }

  await page.getByRole("searchbox", { name: "Rýchlo nájsť cvik" }).fill("Lat pulldown");
  await expect(page.getByRole("heading", { name: "Lat pulldown" })).toBeVisible();

  const exerciseCard = page.locator(".exercise-card").first();
  const fillExerciseNumber = async (name: string, value: string) => {
    await exerciseCard.getByRole("spinbutton", { name }).fill(value);
  };
  await expect(exerciseCard).toBeVisible();
  await fillExerciseNumber("Séria 1 kg", "100");
  await fillExerciseNumber("Séria 1 opakovania", "6");
  await fillExerciseNumber("Séria 1 RIR", "2");
  await fillExerciseNumber("Séria 2 kg", "90");
  await fillExerciseNumber("Séria 2 opakovania", "10");
  await fillExerciseNumber("Séria 2 RIR", "1");
  await expect(page.getByText(/Live e1RM/).first()).toBeVisible();
  await page.getByRole("button", { name: "Uložiť 2 série" }).first().click();
  await expect(page.getByText("Tréning uložený.")).toBeVisible();

  await page.getByRole("button", { name: "Progress" }).first().click();
  await expect(page.getByText("Trend hmotnosti")).toBeVisible();
  await expect(
    page.locator(".chart-card").filter({ hasText: "Hmotnosť" }).getByText("19/06/2026")
  ).toBeVisible();
  await expect(page.getByText("Aspoň 2 merania zobrazia trend.").first()).toBeVisible();

  await page.getByRole("button", { name: "Nastavenia" }).first().click();
  await expect(page.getByRole("spinbutton", { name: "Faktor aktivity" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportovať JSON" }).click();
  await expect((await download).suggestedFilename()).toContain("lean-bulk-export");
  await page.context().close();
});

test("training form keeps working-set inputs readable in wide two-column layout", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1200 });
  await freezeDate(page, "2026-06-19");

  await page.goto("/");
  await page.getByRole("button", { name: "Lokálny demo režim" }).click();
  await page.getByRole("button", { name: "Tréning" }).first().click();

  const exerciseCard = page.locator(".exercise-card").first();
  await expect(exerciseCard).toBeVisible();

  const workingSet = exerciseCard.locator(".working-set").first();
  const workingSetBox = await workingSet.boundingBox();
  expect(workingSetBox?.width).toBeGreaterThanOrEqual(520);

  const firstSetControls = workingSet.locator(".number-stepper-control");
  await expect(firstSetControls).toHaveCount(3);
});

test("mobile training finder stays readable and inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freezeDate(page, "2026-06-19");

  await page.goto("/");
  await page.getByRole("button", { name: "Lokálny demo režim" }).click();
  await page.getByRole("button", { name: "Tréning" }).first().click();

  const finder = page.getByRole("searchbox", { name: "Rýchlo nájsť cvik" });
  await expect(finder).toBeVisible();
  await finder.fill("chrbát");
  await expect(page.getByRole("heading", { name: "Chrbát" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Chest-supported row" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lat pulldown" })).toBeVisible();

  const finderBox = await finder.boundingBox();
  expect(finderBox?.height).toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390);
});

test("recommendation uses the values recorded so far without a calendar deadline", async ({ page }) => {
  await freezeDate(page, "2026-06-26");
  const dailyEntries = Array.from({ length: 8 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 5, 19 + index))
      .toISOString()
      .slice(0, 10);
    return {
      date,
      dayTypeOverride: "rest",
      weightKg: 81.4,
      waistCm: 82,
      calories: 2700,
      sleepScore: 8,
      readinessScore: 8,
      updatedAtMs: index + 1
    };
  });

  await page.goto("/");
  await page.evaluate((entries) => {
    localStorage.setItem("lean-bulk-tracker-demo-v1", JSON.stringify({
      profile: {
        startDate: "2026-06-19",
        startingWeightKg: 81.4,
        trainingCalories: 2900,
        restCalories: 2700,
        proteinGrams: 180,
        fatGrams: 50,
        targetGainMinPct: 0.05,
        targetGainMaxPct: 0.25,
        schemaVersion: 2,
        nutrition: {
          phase: "lean_bulk",
          experience: "advanced",
          activityFactor: 1.55,
          proteinGPerKg: 1.8,
          fatGPerKg: 0.8,
          trainingDayPremiumKcal: 200,
          setupCompletedAtMs: 1
        }
      },
      dailyEntries: entries,
      exercises: [],
      trainingDays: [],
      topSets: [{
        id: "2026-06-18__rdl",
        date: "2026-06-18",
        exerciseId: "rdl",
        weightKg: 100,
        reps: 8,
        rir: 1,
        estimated1RmKg: 126.67,
        updatedAtMs: 1
      }, {
        id: "2026-06-26__rdl",
        date: "2026-06-26",
        exerciseId: "rdl",
        weightKg: 100,
        reps: 8,
        rir: 1,
        estimated1RmKg: 126.67,
        updatedAtMs: 2
      }],
      targets: [{
        id: "2026-06-19",
        effectiveDate: "2026-06-19",
        training: {
          calories: 2900,
          proteinGrams: 180,
          carbsGrams: 335,
          fatGrams: 50
        },
        rest: {
          calories: 2700,
          proteinGrams: 180,
          carbsGrams: 285,
          fatGrams: 50
        },
        reason: "Initial",
        createdAtMs: 1,
        source: "initial"
      }],
      recommendations: []
    }));
  }, dailyEntries);
  await page.reload();
  await page.getByRole("button", { name: "Lokálny demo režim" }).click();

  await expect(page.getByText(/19\/06\/2026 – 26\/06\/2026/)).toBeVisible();
  await expect(page.getByLabel("Použité dáta odporúčania")).toContainText("Váha8");
  await expect(page.getByLabel("Dáta pre odporúčanie")).toContainText("8 dní");
  await expect(page.getByRole("button", { name: "Prijať" })).toBeVisible();
});
