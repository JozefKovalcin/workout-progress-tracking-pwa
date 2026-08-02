import { addDays } from "date-fns";
import { useRef, useState } from "react";
import {
  formatDisplayDate,
  fromLocalDate,
  toLocalDate
} from "../../domain/date";
import { calculateLeanBulkMacros } from "../../domain/macros";
import { nutritionPreferencesFor } from "../../domain/nutrition";
import {
  RECOMMENDATION_CONFIG_VERSION,
  RECOMMENDATION_ENGINE_VERSION
} from "../../domain/recommendationConfig";
import type { LocalDate, MacroTargets, TargetPeriod } from "../../domain/types";
import type {
  StoredRecommendation,
  TrackerDataSource,
  TrackerSnapshot
} from "../../data/trackerData";
import { evaluateCurrentRecommendation } from "../recommendationFlow";
import { reasonLabels } from "../helpers";

interface RecommendationCardProps {
  snapshot: TrackerSnapshot;
  today: LocalDate;
  currentTargets: { training: MacroTargets; rest: MacroTargets };
  data: TrackerDataSource;
  uid: string;
}

export function RecommendationCard({
  snapshot,
  today,
  currentTargets,
  data,
  uid
}: RecommendationCardProps) {
  const [open, setOpen] = useState(true);
  const [deciding, setDeciding] = useState(false);
  const [decisionError, setDecisionError] = useState("");
  const decidingRef = useRef(false);
  const profile = snapshot.profile!;
  const evaluation = evaluateCurrentRecommendation(snapshot, today);
  const metrics = evaluation?.metrics;
  const result = evaluation?.result ?? null;
  const windowStart = evaluation?.windowStart;
  const windowEnd = evaluation?.windowEnd;
  const preferences = nutritionPreferencesFor(profile);

  const decide = async (accepted: boolean) => {
    if (
      !result ||
      !metrics ||
      !evaluation ||
      decidingRef.current
    ) return;
    decidingRef.current = true;
    setDeciding(true);
    setDecisionError("");
    const recommendation: StoredRecommendation = {
      ...result,
      schemaVersion: 2,
      engineVersion: RECOMMENDATION_ENGINE_VERSION,
      configVersion: RECOMMENDATION_CONFIG_VERSION,
      generatedAtMs: fromLocalDate(today).valueOf(),
      id: evaluation.id,
      windowStart: evaluation.windowStart,
      windowEnd: evaluation.windowEnd,
      metrics,
      ...(evaluation.adaptiveTdee
        ? { adaptiveTdee: evaluation.adaptiveTdee }
        : {}),
      status: accepted ? "accepted" : "rejected",
      decidedAtMs: fromLocalDate(today).valueOf()
    };
    let next: TargetPeriod | undefined;
    if (accepted) {
      const effectiveDate = toLocalDate(addDays(fromLocalDate(today), 1));
      const weightKg =
        Number.isFinite(metrics.averageWeightKg) && metrics.averageWeightKg > 0
          ? metrics.averageWeightKg
          : profile.startingWeightKg;
      const training = calculateLeanBulkMacros({
        calories:
          currentTargets.training.calories + result.calorieDeltaTraining,
        weightKg,
        proteinGPerKg: preferences.proteinGPerKg,
        fatGPerKg: preferences.fatGPerKg
      });
      const rest = calculateLeanBulkMacros({
        calories: currentTargets.rest.calories + result.calorieDeltaRest,
        weightKg,
        proteinGPerKg: preferences.proteinGPerKg,
        fatGPerKg: preferences.fatGPerKg
      });
      const trainingDays = snapshot.trainingDays.filter((day) => day.enabled).length;
      next = {
        id: effectiveDate,
        effectiveDate,
        training,
        rest,
        reason: result.reasonCodes.join(", "),
        createdAtMs: fromLocalDate(today).valueOf(),
        engineVersion: RECOMMENDATION_ENGINE_VERSION,
        configVersion: RECOMMENDATION_CONFIG_VERSION,
        ...(evaluation.adaptiveTdee
          ? { adaptiveTdeeKcal: evaluation.adaptiveTdee.kcal }
          : {}),
        averageCalories: Math.round(
          (training.calories * trainingDays +
            rest.calories * (7 - trainingDays)) /
            7
        ),
        source: "recommendation"
      };
    }
    try {
      await data.decideRecommendation(uid, recommendation, next);
    } catch (error) {
      setDecisionError(
        error instanceof Error
          ? error.message
          : "Rozhodnutie sa nepodarilo uložiť."
      );
    } finally {
      decidingRef.current = false;
      setDeciding(false);
    }
  };

  return (
    <section className="panel recommendation">
      <button className="panel-toggle" aria-label="Odporúčanie" onClick={() => setOpen(!open)}>
        <span><small>Priebežné vyhodnotenie</small><strong>Odporúčanie</strong></span>
        <span>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="recommendation-body">
          {windowStart && windowEnd && (
            <p className="evaluation-period">
              Použité záznamy: <strong>{formatDisplayDate(windowStart)} – {formatDisplayDate(windowEnd)}</strong>
            </p>
          )}
          {metrics && (
            <div className="evaluation-metrics" aria-label="Použité dáta odporúčania">
              <div><span>Dni</span><strong>{evaluation?.entryDays ?? 0}</strong></div>
              <div><span>Váha</span><strong>{metrics.weightEntries}</strong></div>
              <div><span>Kalórie</span><strong>{metrics.calorieDays}</strong></div>
              <div><span>Pás</span><strong>{metrics.waistEntries}</strong></div>
              <div><span>Výkon</span><strong>{metrics.performancePercent === null ? "bez porovnania" : `${metrics.performancePercent.toFixed(1)} %`}</strong></div>
            </div>
          )}
          {result && (
            <div className="recommendation-audit">
              <span className={`status-pill ${result.dataQuality.level === "high" ? "status-good" : result.dataQuality.level === "medium" ? "status-warning" : "status-neutral"}`}>
                {result.isProvisional ? "Predbežné" : "Stabilné"} · kvalita dát {result.dataQuality.level} · {result.dataQuality.score} %
              </span>
              {evaluation?.adaptiveTdee && (
                <p>
                  Adaptívny výdaj: <strong>{evaluation.adaptiveTdee.kcal} kcal/deň</strong>{" "}
                  ({evaluation.adaptiveTdee.lowKcal}–{evaluation.adaptiveTdee.highKcal})
                </p>
              )}
              <small>Výpočet {RECOMMENDATION_ENGINE_VERSION} · konfigurácia {RECOMMENDATION_CONFIG_VERSION}</small>
            </div>
          )}
          {result?.status === "insufficient" && (
            <><p><strong>Zatiaľ nemeníme ciele.</strong> Odporúčanie sa prepočíta po každom ďalšom zázname; momentálne ešte chýbajú spoľahlivé dáta.</p>
              <ul>{result.missingData.map((item) => <li key={item}>{item}</li>)}</ul></>
          )}
          {result?.status === "hold" && <><p><strong>Bez zmeny.</strong> Aktuálne trendy podporujú ponechanie cieľov. Pokračuj v zapisovaní; odporúčanie sa priebežne prepočíta.</p>
            <ul>
              {result.reasonCodes.map((code) => <li key={code}>{reasonLabels[code] ?? code}</li>)}
              {result.missingData.map((item) => <li key={item}>{item}</li>)}
            </ul></>}
          {(result?.status === "accepted" || result?.status === "rejected") && <p><strong>{result.status === "accepted" ? "Odporúčanie prijaté" : "Odporúčanie odmietnuté"}.</strong></p>}
          {result?.status === "pending" && (
            <>
              <div className="recommendation-grid">
                <div><small>Tréning</small><strong>{currentTargets.training.calories} → {currentTargets.training.calories + result.calorieDeltaTraining} kcal</strong></div>
                <div><small>Voľno</small><strong>{currentTargets.rest.calories} → {currentTargets.rest.calories + result.calorieDeltaRest} kcal</strong></div>
              </div>
              <p>Istota: <strong>{result.confidence}</strong></p>
              <ul>{result.reasonCodes.map((code) => <li key={code}>{reasonLabels[code] ?? code}</li>)}</ul>
              <div className="button-row"><button className="primary" disabled={deciding} onClick={() => void decide(true)}>{deciding ? "Ukladám…" : "Prijať"}</button><button className="secondary" disabled={deciding} onClick={() => void decide(false)}>Odmietnuť</button></div>
              {decisionError && <p className="error">{decisionError}</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
