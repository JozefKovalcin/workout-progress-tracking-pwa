import { addDays } from "date-fns";
import { useRef, useState } from "react";
import {
  formatDisplayDate,
  fromLocalDate,
  toLocalDate
} from "../../domain/date";
import { calculateMacros } from "../../domain/macros";
import type { LocalDate, MacroTargets, TargetPeriod } from "../../domain/types";
import type {
  StoredRecommendation,
  TrackerDataSource,
  TrackerSnapshot
} from "../../data/trackerData";
import {
  deriveBlock,
  resolveRecommendationFlow
} from "../recommendationFlow";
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
  const markerBlock = deriveBlock(
    profile,
    snapshot.targets,
    snapshot.recommendations,
    today
  );
  const {
    block: { day },
    evaluation
  } = resolveRecommendationFlow(
    snapshot,
    markerBlock.blockStart,
    profile.evaluationDays,
    today
  );
  const metrics = evaluation?.metrics;
  const result = evaluation?.result ?? null;
  const evaluatedBlockStart = evaluation?.blockStart;
  const evaluatedBlockEnd = evaluation?.blockEnd;

  const decide = async (accepted: boolean) => {
    if (
      !result ||
      !metrics ||
      !evaluatedBlockStart ||
      !evaluatedBlockEnd ||
      decidingRef.current
    ) return;
    decidingRef.current = true;
    setDeciding(true);
    setDecisionError("");
    const recommendation: StoredRecommendation = {
      ...result,
      id: evaluatedBlockEnd,
      windowStart: evaluatedBlockStart,
      windowEnd: evaluatedBlockEnd,
      metrics,
      status: accepted ? "accepted" : "rejected",
      decidedAtMs: fromLocalDate(today).valueOf()
    };
    let next: TargetPeriod | undefined;
    if (accepted) {
      const effectiveDate = toLocalDate(addDays(fromLocalDate(today), 1));
      next = {
        id: effectiveDate,
        effectiveDate,
        training: calculateMacros(currentTargets.training.calories + result.calorieDeltaTraining, profile.proteinGrams, profile.fatGrams),
        rest: calculateMacros(currentTargets.rest.calories + result.calorieDeltaRest, profile.proteinGrams, profile.fatGrams),
        reason: result.reasonCodes.join(", "),
        createdAtMs: fromLocalDate(today).valueOf()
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
        <span><small>Kalibrácia deň {day}/14</small><strong>Odporúčanie</strong></span>
        <span>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="recommendation-body">
          {!result && <p><strong>Najprv dokonči 14-dňový blok.</strong> Dovtedy sa kalórie nemenia.</p>}
          {result && evaluatedBlockStart && evaluatedBlockEnd && (
            <p className="evaluation-period">
              Vyhodnotený blok: <strong>{formatDisplayDate(evaluatedBlockStart)} – {formatDisplayDate(evaluatedBlockEnd)}</strong>
            </p>
          )}
          {metrics && (
            <div className="evaluation-metrics" aria-label="Použité dáta odporúčania">
              <div><span>Váha</span><strong>{metrics.validWeightsWeek1 + metrics.validWeightsWeek2}/14</strong></div>
              <div><span>Kalórie</span><strong>{metrics.calorieDays}/14</strong></div>
              <div><span>Pás</span><strong>{metrics.waistDays}/14</strong></div>
              <div><span>Výkon</span><strong>{metrics.performancePercent === null ? "bez porovnania" : `${metrics.performancePercent.toFixed(1)} %`}</strong></div>
            </div>
          )}
          {result?.status === "insufficient" && (
            <><p><strong>Zatiaľ nemeníme ciele.</strong> Výsledok bloku je vypočítaný, ale bezpečnostné podmienky pre úpravu kalórií nie sú splnené.</p>
              <ul>{result.missingData.map((item) => <li key={item}>{item}</li>)}</ul></>
          )}
          {result?.status === "hold" && <p><strong>Bez zmeny.</strong> Pokračuj ďalší blok a zbieraj konzistentné dáta.</p>}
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
