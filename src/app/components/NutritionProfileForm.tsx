import { addDays } from "date-fns";
import { useMemo, useState, type FormEvent } from "react";
import { fromLocalDate, toLocalDate } from "../../domain/date";
import {
  calculateLeanBulkMacros,
  distributeWeeklyCalories
} from "../../domain/macros";
import {
  estimateInitialTdee,
  nutritionPreferencesFor
} from "../../domain/nutrition";
import {
  RECOMMENDATION_CONFIG,
  RECOMMENDATION_CONFIG_VERSION,
  RECOMMENDATION_ENGINE_VERSION
} from "../../domain/recommendationConfig";
import type {
  LocalDate,
  NutritionPreferences,
  TargetPeriod,
  TrackerProfile,
  TrainingExperience
} from "../../domain/types";
import type {
  TrackerDataSource,
  TrackerSnapshot
} from "../../data/trackerData";
import { validateTrackerProfile } from "../../domain/validation";
import { NumberStepper } from "./NumberStepper";

interface NutritionProfileFormProps {
  snapshot: TrackerSnapshot;
  data: TrackerDataSource;
  uid: string;
  today: LocalDate;
}

function optionalNumber(value: string) {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function NutritionProfileForm({
  snapshot,
  data,
  uid,
  today
}: NutritionProfileFormProps) {
  const profile = snapshot.profile!;
  const defaults = nutritionPreferencesFor(profile);
  const [experience, setExperience] = useState<TrainingExperience>(defaults.experience);
  const [sex, setSex] = useState(defaults.sexForEquation ?? "");
  const [age, setAge] = useState(defaults.ageYears?.toString() ?? "");
  const [height, setHeight] = useState(defaults.heightCm?.toString() ?? "");
  const [bodyFat, setBodyFat] = useState(defaults.bodyFatPercent?.toString() ?? "");
  const [measuredRmr, setMeasuredRmr] = useState(defaults.measuredRmrKcal?.toString() ?? "");
  const [activityFactor, setActivityFactor] = useState(defaults.activityFactor.toString());
  const [protein, setProtein] = useState(defaults.proteinGPerKg.toString());
  const [fat, setFat] = useState(defaults.fatGPerKg.toString());
  const [premium, setPremium] = useState(defaults.trainingDayPremiumKcal.toString());
  const [creatineChangeDate, setCreatineChangeDate] = useState(defaults.creatineChangeDate ?? "");
  const [largeCarbChangeDate, setLargeCarbChangeDate] = useState(defaults.largeCarbChangeDate ?? "");
  const [applyInitialTarget, setApplyInitialTarget] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const latestWeight = [...snapshot.dailyEntries]
    .filter((entry) => Number.isFinite(entry.weightKg) && entry.date <= today)
    .sort((left, right) => left.date.localeCompare(right.date))
    .at(-1)?.weightKg ?? profile.startingWeightKg;

  const candidate = useMemo<TrackerProfile>(() => {
    const nutrition: NutritionPreferences = {
      phase: "lean_bulk",
      experience,
      activityFactor: Number(activityFactor),
      proteinGPerKg: Number(protein),
      fatGPerKg: Number(fat),
      trainingDayPremiumKcal: Number(premium),
      ...(optionalNumber(age) !== undefined ? { ageYears: optionalNumber(age) } : {}),
      ...(optionalNumber(height) !== undefined ? { heightCm: optionalNumber(height) } : {}),
      ...(sex ? { sexForEquation: sex as "male" | "female" } : {}),
      ...(optionalNumber(bodyFat) !== undefined ? { bodyFatPercent: optionalNumber(bodyFat) } : {}),
      ...(optionalNumber(measuredRmr) !== undefined ? { measuredRmrKcal: optionalNumber(measuredRmr) } : {}),
      ...(creatineChangeDate ? { creatineChangeDate: creatineChangeDate as LocalDate } : {}),
      ...(largeCarbChangeDate ? { largeCarbChangeDate: largeCarbChangeDate as LocalDate } : {})
    };
    return { ...profile, startingWeightKg: latestWeight, nutrition };
  }, [activityFactor, age, bodyFat, creatineChangeDate, experience, fat, height, largeCarbChangeDate, latestWeight, measuredRmr, premium, profile, protein, sex]);
  const estimate = estimateInitialTdee(candidate);
  const distribution = useMemo(() => {
    if (!estimate) return null;
    try {
      return distributeWeeklyCalories(
        estimate.leanBulkAverageCalories,
        snapshot.trainingDays,
        Number(premium)
      );
    } catch {
      return null;
    }
  }, [estimate, premium, snapshot.trainingDays]);
  const previewMacros = useMemo(() => {
    if (!distribution) return null;
    try {
      return {
        training: calculateLeanBulkMacros({
          calories: distribution.trainingCalories,
          weightKg: latestWeight,
          proteinGPerKg: Number(protein),
          fatGPerKg: Number(fat)
        }),
        rest: calculateLeanBulkMacros({
          calories: distribution.restCalories,
          weightKg: latestWeight,
          proteinGPerKg: Number(protein),
          fatGPerKg: Number(fat)
        })
      };
    } catch {
      return null;
    }
  }, [distribution, fat, latestWeight, protein]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage("");
    const preferences = candidate.nutrition!;
    if (
      preferences.activityFactor < RECOMMENDATION_CONFIG.minimumActivityFactor ||
      preferences.activityFactor > RECOMMENDATION_CONFIG.maximumActivityFactor ||
      preferences.proteinGPerKg < RECOMMENDATION_CONFIG.minimumProteinGPerKg ||
      preferences.proteinGPerKg > RECOMMENDATION_CONFIG.maximumProteinGPerKg ||
      preferences.fatGPerKg < RECOMMENDATION_CONFIG.minimumFatGPerKg ||
      preferences.fatGPerKg > RECOMMENDATION_CONFIG.maximumFatGPerKg ||
      preferences.trainingDayPremiumKcal < 0 ||
      preferences.trainingDayPremiumKcal > 500
    ) {
      setMessage("Skontroluj hodnoty profilu a povolené rozsahy.");
      return;
    }

    const completedPreferences = {
      ...preferences,
      setupCompletedAtMs: Date.now()
    };
    const profileWithoutLegacyFlow = Object.fromEntries(
      Object.entries(profile).filter(([key]) => key !== "evaluationDays")
    ) as TrackerProfile;
    let nextProfile: TrackerProfile = {
      ...profileWithoutLegacyFlow,
      schemaVersion: 2,
      targetGainMinPct: RECOMMENDATION_CONFIG.targetGainMinPctPerWeek,
      targetGainMaxPct: RECOMMENDATION_CONFIG.targetGainMaxPctPerWeek,
      proteinGrams: Math.round(latestWeight * preferences.proteinGPerKg),
      fatGrams: Math.round(latestWeight * preferences.fatGPerKg),
      nutrition: completedPreferences
    };
    let target: TargetPeriod | undefined;
    if (applyInitialTarget && estimate && distribution) {
      const effectiveDate = toLocalDate(addDays(fromLocalDate(today), 1));
      const training = calculateLeanBulkMacros({
        calories: distribution.trainingCalories,
        weightKg: latestWeight,
        proteinGPerKg: preferences.proteinGPerKg,
        fatGPerKg: preferences.fatGPerKg
      });
      const rest = calculateLeanBulkMacros({
        calories: distribution.restCalories,
        weightKg: latestWeight,
        proteinGPerKg: preferences.proteinGPerKg,
        fatGPerKg: preferences.fatGPerKg
      });
      nextProfile = {
        ...nextProfile,
        trainingCalories: training.calories,
        restCalories: rest.calories
      };
      target = {
        id: `initial-${effectiveDate}`,
        effectiveDate,
        training,
        rest,
        reason: `Počiatočný odhad TDEE (${estimate.method})`,
        createdAtMs: Date.now(),
        engineVersion: RECOMMENDATION_ENGINE_VERSION,
        configVersion: RECOMMENDATION_CONFIG_VERSION,
        averageCalories: distribution.averageCalories,
        adaptiveTdeeKcal: estimate.tdeeKcal,
        source: "initial"
      };
    }

    const profileErrors = validateTrackerProfile(nextProfile);
    if (profileErrors.length > 0) {
      setMessage(profileErrors.join(" "));
      return;
    }

    setSaving(true);
    try {
      await data.saveProfile(uid, nextProfile, target);
      setMessage(target ? "Profil aj nové ciele sú uložené." : "Profil je uložený. Kalorické ciele sa nezmenili.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Profil sa nepodarilo uložiť.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="nutrition-profile-form" onSubmit={(event) => void submit(event)}>
      <div className="profile-grid">
        <label>Tréningová úroveň
          <select value={experience} onChange={(event) => setExperience(event.target.value as TrainingExperience)}>
            <option value="intermediate">Stredne pokročilý</option>
            <option value="advanced">Pokročilý</option>
          </select>
        </label>
        <label>Pohlavie pre rovnicu
          <select value={sex} onChange={(event) => setSex(event.target.value)}>
            <option value="">Neuvádzať</option>
            <option value="male">Muž</option>
            <option value="female">Žena</option>
          </select>
        </label>
        <NumberStepper label="Vek" name="ageYears" value={age} onRawChange={setAge} step={1} min={14} max={100} suffix="rokov" />
        <NumberStepper label="Výška" name="heightCm" value={height} onRawChange={setHeight} step={1} min={120} max={230} suffix="cm" />
        <NumberStepper label="Telesný tuk (voliteľné)" name="bodyFatPercent" value={bodyFat} onRawChange={setBodyFat} step={0.5} min={3} max={60} suffix="%" />
        <NumberStepper label="Merané RMR (voliteľné)" name="measuredRmrKcal" value={measuredRmr} onRawChange={setMeasuredRmr} step={10} min={800} max={4000} suffix="kcal" />
        <NumberStepper label="Faktor aktivity" name="activityFactor" value={activityFactor} onRawChange={setActivityFactor} step={0.05} min={RECOMMENDATION_CONFIG.minimumActivityFactor} max={RECOMMENDATION_CONFIG.maximumActivityFactor} />
        <NumberStepper label="Bielkoviny" name="proteinGPerKg" value={protein} onRawChange={setProtein} step={0.1} min={RECOMMENDATION_CONFIG.minimumProteinGPerKg} max={RECOMMENDATION_CONFIG.maximumProteinGPerKg} suffix="g/kg" />
        <NumberStepper label="Tuky" name="fatGPerKg" value={fat} onRawChange={setFat} step={0.1} min={RECOMMENDATION_CONFIG.minimumFatGPerKg} max={RECOMMENDATION_CONFIG.maximumFatGPerKg} suffix="g/kg" />
        <NumberStepper label="Prémia tréningového dňa" name="trainingPremium" value={premium} onRawChange={setPremium} step={25} min={0} max={500} suffix="kcal" />
        <label>Zmena kreatínu<input type="date" value={creatineChangeDate} max={today} onChange={(event) => setCreatineChangeDate(event.target.value as LocalDate | "")} /></label>
        <label>Veľká zmena sacharidov<input type="date" value={largeCarbChangeDate} max={today} onChange={(event) => setLargeCarbChangeDate(event.target.value as LocalDate | "")} /></label>
      </div>
      <div className="estimate-preview" aria-live="polite">
        {estimate && distribution ? (
          <>
            <strong>Počiatočný odhad: {estimate.tdeeKcal} kcal TDEE</strong>
            <span>{estimate.method} · surplus {estimate.surplusPercent} % · priemer {distribution.averageCalories} kcal</span>
            <span>Tréning {distribution.trainingCalories} kcal · voľno {distribution.restCalories} kcal</span>
            {previewMacros && <span>
              Makrá: {previewMacros.training.proteinGrams} g bielkovín · {previewMacros.training.fatGrams} g tukov · sacharidy {Math.round(previewMacros.training.carbsGrams)} g tréning / {Math.round(previewMacros.rest.carbsGrams)} g voľno
            </span>}
          </>
        ) : (
          <span>Pre počiatočný TDEE doplň merané RMR, percento tuku alebo vek + výšku + pohlavie.</span>
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={applyInitialTarget} disabled={!estimate} onChange={(event) => setApplyInitialTarget(event.target.checked)} />
        Použiť odhad ako nové kalorické ciele od zajtra
      </label>
      <button className="primary" disabled={saving} type="submit">{saving ? "Ukladám…" : "Uložiť profil"}</button>
      {message && <p role="status" className={message.includes("nepodarilo") || message.includes("Skontroluj") ? "error" : "save-success"}>{message}</p>}
    </form>
  );
}
