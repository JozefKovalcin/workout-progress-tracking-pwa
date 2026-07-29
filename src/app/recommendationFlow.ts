import { addDays, differenceInCalendarDays } from "date-fns";
import { buildEvaluationMetrics } from "../domain/analytics";
import { fromLocalDate, toLocalDate } from "../domain/date";
import { resolveDayType } from "../domain/macros";
import { summarizePerformance } from "../domain/performance";
import { evaluateRecommendation } from "../domain/recommendations";
import type {
  DailyEntry,
  LocalDate,
  RecommendationStatus,
  TargetPeriod,
  TrackerProfile
} from "../domain/types";
import type {
  StoredRecommendation,
  TrackerSnapshot
} from "../data/trackerData";
import { targetsForDate } from "./helpers";

export interface RecommendationBlock {
  blockStart: LocalDate;
  blockEnd: LocalDate;
  day: number;
  actionable: boolean;
}

function blockFromStart(
  blockStart: LocalDate,
  evaluationDays: number,
  today: LocalDate
): RecommendationBlock {
  const blockEnd = toLocalDate(
    addDays(fromLocalDate(blockStart), evaluationDays - 1)
  );
  const elapsedDays =
    differenceInCalendarDays(fromLocalDate(today), fromLocalDate(blockStart)) + 1;

  return {
    blockStart,
    blockEnd,
    day: Math.max(1, Math.min(evaluationDays, elapsedDays)),
    actionable: today > blockEnd
  };
}

export function advanceInformationalBlocks(
  markerBlockStart: LocalDate,
  evaluationDays: number,
  today: LocalDate,
  evaluateBlock: (
    blockStart: LocalDate,
    blockEnd: LocalDate,
    index: number
  ) => RecommendationStatus | undefined
): RecommendationBlock {
  let blockStart = markerBlockStart;
  let index = 0;

  while (true) {
    const block = blockFromStart(blockStart, evaluationDays, today);
    if (!block.actionable) return block;

    const status = evaluateBlock(block.blockStart, block.blockEnd, index);
    if (status !== "hold" && status !== "insufficient") return block;

    blockStart = toLocalDate(addDays(fromLocalDate(block.blockEnd), 1));
    index += 1;
  }
}

export function deriveBlock(
  profile: TrackerProfile,
  targets: TargetPeriod[],
  recommendations: StoredRecommendation[],
  today: LocalDate
): RecommendationBlock {
  const markers = [
    profile.startDate,
    ...targets.map((target) => target.effectiveDate),
    ...recommendations
      .filter((recommendation) =>
        recommendation.status === "rejected" &&
        recommendation.decidedAtMs !== undefined
      )
      .map((recommendation) =>
        toLocalDate(new Date(recommendation.decidedAtMs!))
      )
  ].filter((date) => date <= today);
  const blockStart = markers.sort().at(-1) ?? profile.startDate;
  return blockFromStart(blockStart, profile.evaluationDays, today);
}

export function anchorBlockEntries(
  entries: DailyEntry[],
  blockStart: LocalDate,
  blockEnd: LocalDate
): DailyEntry[] {
  const inBlock = entries.filter(
    (entry) => entry.date >= blockStart && entry.date <= blockEnd
  );
  const earliestUpdatedAt = inBlock.length
    ? Math.min(...inBlock.map((entry) => entry.updatedAtMs))
    : 0;

  return [
    ...inBlock,
    {
      date: blockStart,
      updatedAtMs: earliestUpdatedAt - 1
    }
  ];
}

export function evaluateSnapshotRecommendationBlock(
  snapshot: TrackerSnapshot,
  blockStart: LocalDate,
  blockEnd: LocalDate
) {
  const performance = summarizePerformance(snapshot.topSets, blockEnd);
  const blockEntries = anchorBlockEntries(
    snapshot.dailyEntries,
    blockStart,
    blockEnd
  );
  const metrics = buildEvaluationMetrics(
    blockEntries,
    (date) =>
      targetsForDate(
        snapshot.targets,
        date,
        resolveDayType(
          date,
          snapshot.trainingDays,
          blockEntries.find((row) => row.date === date)?.dayTypeOverride
        )
      ),
    performance
  );
  const stored = snapshot.recommendations.find((item) => item.id === blockEnd);

  return {
    metrics,
    result: stored ?? evaluateRecommendation(metrics)
  };
}

export function resolveRecommendationFlow(
  snapshot: TrackerSnapshot,
  markerBlockStart: LocalDate,
  evaluationDays: number,
  today: LocalDate
) {
  let latestInformationalEvaluation:
    | (ReturnType<typeof evaluateSnapshotRecommendationBlock> & {
        blockStart: LocalDate;
        blockEnd: LocalDate;
      })
    | null = null;
  const block = advanceInformationalBlocks(
    markerBlockStart,
    evaluationDays,
    today,
    (blockStart, blockEnd) => {
      const evaluation = evaluateSnapshotRecommendationBlock(
        snapshot,
        blockStart,
        blockEnd
      );
      if (
        evaluation.result.status === "hold" ||
        evaluation.result.status === "insufficient"
      ) {
        latestInformationalEvaluation = {
          ...evaluation,
          blockStart,
          blockEnd
        };
      }
      return evaluation.result.status;
    }
  );
  const evaluation = block.actionable
    ? {
        ...evaluateSnapshotRecommendationBlock(
          snapshot,
          block.blockStart,
          block.blockEnd
        ),
        blockStart: block.blockStart,
        blockEnd: block.blockEnd
      }
    : latestInformationalEvaluation;

  return { block, evaluation };
}
