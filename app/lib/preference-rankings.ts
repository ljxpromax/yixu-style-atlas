import {
  MAX_FEEDBACK,
  restorePreferenceModel,
  type EvaluationMetrics,
  type Feedback,
  type PreferenceChannel,
  type PreferenceEvaluation,
  type TrainingMetrics,
  type TrainingResult,
} from "./preference-mlp";

export const PREFERENCE_CHANNELS = ["wear", "inspire"] as const;
export type LearnedRanking = {
  signature: string;
  referenceIds: string[];
  result: TrainingResult;
  evaluation: PreferenceEvaluation | null;
  evaluationState: "running" | "finished" | "unavailable";
};
export type LearnedRankings = Partial<Record<PreferenceChannel, LearnedRanking>>;
export type StoredRankings = { version: 1; featureRevision: string; models: LearnedRankings };

export function rankingSignature(feedback: Feedback[], referenceIds: readonly string[], channel: PreferenceChannel) {
  const votes = feedback.flatMap(item =>
    item.channel === channel && (item.choice === "left" || item.choice === "right")
      ? [JSON.stringify([item.leftId, item.rightId, item.choice])] : [],
  );
  return JSON.stringify([[...referenceIds].sort(), votes.sort()]);
}

function isNumber(value: unknown, min: number, max = Infinity): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isCount(value: unknown, min = 0, max = MAX_FEEDBACK): value is number {
  return isNumber(value, min, max) && Number.isInteger(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validIds(value: unknown, referenceIds: readonly string[]): value is string[] {
  return Array.isArray(value) && value.length <= referenceIds.length && new Set(value).size === value.length &&
    value.every(id => typeof id === "string" && referenceIds.includes(id));
}

function validTrainingMetrics(metrics: unknown, pairs: number): metrics is TrainingMetrics {
  return isObject(metrics) && metrics.trainingPairs === pairs &&
    isCount(metrics.skippedPairs) && isCount(metrics.neitherPairs) && isCount(metrics.epochs, 1, 1000) &&
    isNumber(metrics.initialLoss, 0) && isNumber(metrics.finalLoss, 0) && isNumber(metrics.trainingAccuracy, 0, 1);
}

function validEvaluationMetrics(metrics: unknown, pairs: number): metrics is EvaluationMetrics {
  return isObject(metrics) && metrics.count === pairs &&
    isCount(metrics.correct, 0, pairs) && isCount(metrics.ties, 0, pairs - metrics.correct) &&
    isNumber(metrics.accuracy, 0, 1) && isNumber(metrics.logLoss, 0);
}

function validEvaluation(evaluation: unknown, referenceIds: string[]): evaluation is PreferenceEvaluation {
  return isObject(evaluation) && evaluation.method === "image-disjoint" &&
    validIds(evaluation.trainImageIds, referenceIds) && validIds(evaluation.testImageIds, referenceIds) &&
    evaluation.trainImageIds.every(id => !(evaluation.testImageIds as string[]).includes(id)) &&
    isCount(evaluation.trainPairs, 4) && isCount(evaluation.testPairs, 2) && isCount(evaluation.excludedCrossPairs) &&
    validEvaluationMetrics(evaluation.mlp, evaluation.testPairs) && validEvaluationMetrics(evaluation.linear, evaluation.testPairs) &&
    typeof evaluation.note === "string" && evaluation.note.length <= 512;
}

export function restoreRankings(input: unknown, featureRevision: string, referenceIds: string[], dimensions: number): LearnedRankings {
  const restored: LearnedRankings = {};
  if (!isObject(input) || input.version !== 1 || input.featureRevision !== featureRevision || !isObject(input.models)) return restored;
  for (const channel of PREFERENCE_CHANNELS) {
    const entry = input.models[channel];
    if (!isObject(entry) || typeof entry.signature !== "string" || !entry.signature || entry.signature.length > 500_000 ||
      !validIds(entry.referenceIds, referenceIds) || entry.referenceIds.length < 2 || !isObject(entry.result)) continue;
    const { result } = entry;
    const model = restorePreferenceModel(result.model);
    if (!model || model.channel !== channel || model.inputSize !== dimensions || model.trainedPairs < 2 ||
      result.pairCount !== model.trainedPairs || !validIds(result.trainedImageIds, entry.referenceIds) ||
      result.trainedImageIds.length < 2 || !validTrainingMetrics(result.metrics, model.trainedPairs)) continue;
    const evaluation = validEvaluation(entry.evaluation, entry.referenceIds) ? entry.evaluation : null;
    restored[channel] = {
      signature: entry.signature, referenceIds: entry.referenceIds,
      result: { model, metrics: result.metrics, trainedImageIds: result.trainedImageIds, pairCount: model.trainedPairs },
      evaluation,
      evaluationState: entry.evaluationState === "finished" && (entry.evaluation === null || evaluation) ? "finished" : "unavailable",
    };
  }
  return restored;
}
