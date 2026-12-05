/**
 * A small, trainable preference network over frozen visual embeddings.
 * It learns relative choices, not objective aesthetic quality. No hand-labelled
 * style coordinates or unobserved clicks are used as training targets.
 */
export type PreferenceChannel = "wear" | "inspire";
export type PreferenceChoice = "left" | "right" | "neither" | "skip";
export type FeatureMap = Record<string, readonly number[]>;
export type Feedback = {
  leftId: string;
  rightId: string;
  channel: PreferenceChannel;
  choice: PreferenceChoice;
  createdAt: number;
};

export const MAX_FEEDBACK = 512;
export const MAX_FEATURE_DIMENSION = 2048;
const MAX_FEATURES = 2048;
const DEFAULT_SEED = 18181;

export type MLPModel = {
  version: 1;
  kind: "pairwise-mlp";
  channel: PreferenceChannel;
  inputSize: number;
  hiddenSize: number;
  /** Row-major matrix: hiddenSize rows, inputSize columns. */
  w1: number[];
  b1: number[];
  w2: number[];
  seed: number;
  trainedPairs: number;
};

export type ModelGradient = Pick<MLPModel, "w1" | "b1" | "w2">;
export type TrainingProgress = { epoch: number; epochs: number; loss: number };
export type TrainingOptions = {
  epochs?: number;
  hiddenSize?: number;
  learningRate?: number;
  l2?: number;
  seed?: number;
  signal?: AbortSignal;
  onProgress?: (progress: TrainingProgress) => void;
};
export type TrainingMetrics = {
  trainingPairs: number;
  skippedPairs: number;
  neitherPairs: number;
  epochs: number;
  initialLoss: number | null;
  finalLoss: number | null;
  /** Fit to the training choices only; never a generalisation estimate. */
  trainingAccuracy: number | null;
};
export type TrainingResult = {
  model: MLPModel | null;
  metrics: TrainingMetrics;
  trainedImageIds: string[];
  pairCount: number;
};
export type EvaluationMetrics = {
  accuracy: number;
  logLoss: number;
  correct: number;
  ties: number;
  count: number;
};
export type HoldoutSplit = {
  method: "image-disjoint";
  trainImageIds: string[];
  testImageIds: string[];
  trainFeedback: Feedback[];
  testFeedback: Feedback[];
  excludedCrossPairs: number;
};
export type PreferenceEvaluation = {
  method: "image-disjoint";
  trainImageIds: string[];
  testImageIds: string[];
  trainPairs: number;
  testPairs: number;
  excludedCrossPairs: number;
  mlp: EvaluationMetrics;
  linear: EvaluationMetrics;
  /** These are exploratory measurements on a small, fixed split. */
  note: string;
};

type PreparedPair = { left: number[]; right: number[]; target: 0 | 1 };

function validChannel(value: unknown): value is PreferenceChannel {
  return value === "wear" || value === "inspire";
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && value.trim() === value;
}

/** Unit normalisation is identical during training and prediction. */
export function normalizeFeature(value: unknown, expectedSize?: number): number[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FEATURE_DIMENSION ||
      (expectedSize !== undefined && value.length !== expectedSize)) return null;
  let squaredNorm = 0;
  for (const x of value) {
    if (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1e6) return null;
    squaredNorm += x * x;
  }
  if (squaredNorm < 1e-20 || !Number.isFinite(squaredNorm)) return null;
  const norm = Math.sqrt(squaredNorm);
  return value.map((x: number) => x / norm);
}

function prepareFeatures(features: FeatureMap): FeatureMap {
  const result: FeatureMap = Object.create(null) as FeatureMap;
  if (!features || typeof features !== "object" || Array.isArray(features)) return result;
  let dimension: number | undefined;
  for (const [id, feature] of Object.entries(features).slice(0, MAX_FEATURES)) {
    if (!validId(id)) continue;
    const normalized = normalizeFeature(feature, dimension);
    if (!normalized) continue;
    dimension = normalized.length;
    result[id] = normalized;
  }
  return result;
}

function pairKey(value: Pick<Feedback, "channel" | "leftId" | "rightId">): string {
  return JSON.stringify([value.channel, value.leftId, value.rightId]);
}

/**
 * Last array occurrence wins for an unordered pair within one channel. Swapping
 * image positions also swaps the response. A later skip/neither replaces an old
 * preference instead of accidentally retaining it. Unknown images are ignored
 * when a feature map is supplied. Timestamps never override array order.
 */
export function sanitizeFeedback(input: unknown, features?: FeatureMap): Feedback[] {
  if (!Array.isArray(input)) return [];
  const knownFeatures = features === undefined ? undefined : prepareFeatures(features);
  const unique = new Map<string, Feedback>();
  for (const entry of input.slice(-MAX_FEEDBACK * 4)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const { leftId, rightId, channel, choice, createdAt } = entry as Partial<Feedback>;
    if (!validId(leftId) || !validId(rightId) || leftId === rightId || !validChannel(channel) ||
        !["left", "right", "neither", "skip"].includes(choice as string) ||
        typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) continue;
    if (knownFeatures && (!Object.hasOwn(knownFeatures, leftId) || !Object.hasOwn(knownFeatures, rightId))) continue;
    const reversed = leftId > rightId;
    const item: Feedback = {
      leftId: reversed ? rightId : leftId,
      rightId: reversed ? leftId : rightId,
      channel,
      choice: reversed && choice === "left" ? "right" : reversed && choice === "right" ? "left" : choice as PreferenceChoice,
      createdAt,
    };
    const key = pairKey(item);
    unique.delete(key);
    unique.set(key, item);
  }
  return [...unique.values()].slice(-MAX_FEEDBACK);
}

export function upsertFeedback(input: unknown, next: Feedback, features?: FeatureMap): Feedback[] {
  return sanitizeFeedback([...sanitizeFeedback(input, features), next], features);
}

/** Removes the most recently stored pair. To undo an edit, restore a UI snapshot. */
export function undoFeedback(input: unknown, features?: FeatureMap): Feedback[] {
  return sanitizeFeedback(input, features).slice(0, -1);
}

function randomGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, Math.floor(value))) : fallback;
}

function boundedNumber(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, value)) : fallback;
}

/** Exported to support reproducible experiments and gradient verification. */
export function createPreferenceModel(inputSize: number, channel: PreferenceChannel, hiddenSize = 16, seed = DEFAULT_SEED): MLPModel {
  if (!Number.isInteger(inputSize) || inputSize < 1 || inputSize > MAX_FEATURE_DIMENSION || !validChannel(channel)) {
    throw new Error("Invalid model input dimensions or preference channel.");
  }
  const hidden = boundedInteger(hiddenSize, 16, 1, 64);
  const modelSeed = boundedInteger(seed, DEFAULT_SEED, 0, 0xffffffff);
  const random = randomGenerator(modelSeed);
  const scale = Math.sqrt(6 / (inputSize + hidden));
  return {
    version: 1, kind: "pairwise-mlp", channel, inputSize, hiddenSize: hidden,
    w1: Array.from({ length: inputSize * hidden }, () => (random() * 2 - 1) * scale),
    b1: Array.from({ length: hidden }, () => (random() * 2 - 1) * 0.01),
    w2: Array.from({ length: hidden }, () => (random() * 2 - 1) / Math.sqrt(hidden)),
    seed: modelSeed, trainedPairs: 0,
  };
}

/** Do not trust persisted weights or reuse them with a different visual encoder. */
export function restorePreferenceModel(input: unknown): MLPModel | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const m = input as MLPModel;
  if (m.version !== 1 || m.kind !== "pairwise-mlp" || !validChannel(m.channel) ||
      !Number.isInteger(m.inputSize) || m.inputSize < 1 || m.inputSize > MAX_FEATURE_DIMENSION ||
      !Number.isInteger(m.hiddenSize) || m.hiddenSize < 1 || m.hiddenSize > 64 ||
      !Number.isSafeInteger(m.seed) || m.seed < 0 || m.seed > 0xffffffff ||
      !Number.isInteger(m.trainedPairs) || m.trainedPairs < 0 || m.trainedPairs > MAX_FEEDBACK) return null;
  for (const [values, size] of [[m.w1, m.inputSize * m.hiddenSize], [m.b1, m.hiddenSize], [m.w2, m.hiddenSize]] as const) {
    if (!Array.isArray(values) || values.length !== size || values.some(x => typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1e3)) return null;
  }
  return { ...m, w1: [...m.w1], b1: [...m.b1], w2: [...m.w2] };
}

function forward(model: MLPModel, feature: readonly number[]): { hidden: number[]; score: number } {
  const hidden = new Array<number>(model.hiddenSize);
  let score = 0;
  for (let h = 0; h < model.hiddenSize; h++) {
    let activation = model.b1[h];
    const offset = h * model.inputSize;
    for (let d = 0; d < model.inputSize; d++) activation += model.w1[offset + d] * feature[d];
    hidden[h] = Math.tanh(activation);
    score += model.w2[h] * hidden[h];
  }
  return { hidden, score };
}

/** Returns a relative score (logit), not a calibrated liking probability. */
export function scorePreference(model: MLPModel, feature: readonly number[]): number {
  const normalized = normalizeFeature(feature, model.inputSize);
  if (!normalized) throw new Error("Image features do not match this preference model.");
  const score = forward(model, normalized).score;
  if (!Number.isFinite(score)) throw new Error("The preference model contains invalid weights.");
  return score;
}

/** Learned hidden activations; dimensions have no assigned semantic names. */
export function hiddenRepresentation(model: MLPModel, feature: readonly number[]): number[] {
  const normalized = normalizeFeature(feature, model.inputSize);
  if (!normalized) throw new Error("Image features do not match this preference model.");
  const hidden = forward(model, normalized).hidden;
  if (hidden.some(value => !Number.isFinite(value))) throw new Error("The preference model contains invalid weights.");
  return hidden;
}

function sigmoid(value: number): number {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

function softplus(value: number): number {
  return Math.max(value, 0) + Math.log1p(Math.exp(-Math.abs(value)));
}

/** Uncalibrated model probability of preferring left within this particular pair. */
export function comparePreference(model: MLPModel, left: readonly number[], right: readonly number[]): number {
  return sigmoid(scorePreference(model, left) - scorePreference(model, right));
}

function zeros(model: MLPModel): ModelGradient {
  return { w1: new Array(model.w1.length).fill(0), b1: new Array(model.b1.length).fill(0), w2: new Array(model.w2.length).fill(0) };
}

function objective(model: MLPModel, pairs: PreparedPair[], l2: number): { loss: number; gradient: ModelGradient } {
  const gradient = zeros(model);
  const inverseCount = 1 / pairs.length;
  const images = new Map<readonly number[], { hidden: number[]; score: number; scoreGradient: number }>();

  function activations(feature: readonly number[]) {
    const cached = images.get(feature);
    if (cached) return cached;
    const entry = { ...forward(model, feature), scoreGradient: 0 };
    images.set(feature, entry);
    return entry;
  }

  let loss = 0;
  for (const pair of pairs) {
    const left = activations(pair.left);
    const right = activations(pair.right);
    const difference = left.score - right.score;
    loss += (softplus(difference) - pair.target * difference) * inverseCount;
    const delta = (sigmoid(difference) - pair.target) * inverseCount;
    left.scoreGradient += delta;
    right.scoreGradient -= delta;
  }

  // Batch weights stay fixed, so each image can backpropagate all its pair contributions together.
  for (const [feature, { hidden, scoreGradient }] of images) {
    for (let h = 0; h < model.hiddenSize; h++) {
      gradient.w2[h] += scoreGradient * hidden[h];
      const hiddenGradient = scoreGradient * model.w2[h] * (1 - hidden[h] * hidden[h]);
      gradient.b1[h] += hiddenGradient;
      const offset = h * model.inputSize;
      for (let d = 0; d < model.inputSize; d++) {
        gradient.w1[offset + d] += hiddenGradient * feature[d];
      }
    }
  }
  // Standard L2 on both weight matrices; no penalty on hidden biases.
  for (const key of ["w1", "w2"] as const) {
    for (let i = 0; i < model[key].length; i++) {
      loss += 0.5 * l2 * model[key][i] * model[key][i];
      gradient[key][i] += l2 * model[key][i];
    }
  }
  return { loss, gradient };
}

/** Analytic gradient of a single comparison, including optional L2. */
export function mlpPairLossAndGradient(
  model: MLPModel, left: readonly number[], right: readonly number[], preferredLeft: boolean, l2 = 0,
): { loss: number; gradient: ModelGradient } {
  const normalizedLeft = normalizeFeature(left, model.inputSize);
  const normalizedRight = normalizeFeature(right, model.inputSize);
  if (!normalizedLeft || !normalizedRight || !Number.isFinite(l2) || l2 < 0) throw new Error("Invalid comparison features or regularisation.");
  return objective(model, [{ left: normalizedLeft, right: normalizedRight, target: preferredLeft ? 1 : 0 }], l2);
}

function toPairs(features: FeatureMap, feedback: Feedback[]): PreparedPair[] {
  return feedback.filter(f => f.choice === "left" || f.choice === "right").map(f => ({
    left: features[f.leftId] as number[], right: features[f.rightId] as number[], target: f.choice === "left" ? 1 : 0,
  }));
}

function abortIfRequested(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Preference training was cancelled.", "AbortError");
}

function yieldToBrowser(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function checkLoss(loss: number): void {
  if (!Number.isFinite(loss)) throw new Error("Preference training produced a non-finite loss.");
}

function evaluateScores(pairs: PreparedPair[], score: (vector: readonly number[]) => number): EvaluationMetrics {
  let correct = 0, ties = 0, logLoss = 0;
  for (const pair of pairs) {
    const difference = score(pair.left) - score(pair.right);
    if (Math.abs(difference) < 1e-8) ties++;
    else if ((difference > 0) === (pair.target === 1)) correct++;
    logLoss += softplus(difference) - pair.target * difference;
  }
  return { accuracy: (correct + ties * 0.5) / pairs.length, logLoss: logLoss / pairs.length, correct, ties, count: pairs.length };
}

/**
 * Deterministic full-batch Adam. Every call starts from the same seeded weights;
 * deleting/correcting a response therefore removes its influence on retraining.
 * Work yields approximately every 12 ms so the browser can update/cancel.
 */
export async function trainPreferenceModel(
  features: FeatureMap, input: unknown, channel: PreferenceChannel, options: TrainingOptions = {},
): Promise<TrainingResult> {
  if (!validChannel(channel)) throw new Error("Unknown preference channel.");
  abortIfRequested(options.signal);
  const normalized = prepareFeatures(features);
  const feedback = sanitizeFeedback(input, normalized).filter(f => f.channel === channel);
  const pairs = toPairs(normalized, feedback);
  const trainedImageIds = [...new Set(feedback.filter(f => f.choice === "left" || f.choice === "right").flatMap(f => [f.leftId, f.rightId]))].sort();
  const metrics: TrainingMetrics = {
    trainingPairs: pairs.length,
    skippedPairs: feedback.filter(f => f.choice === "skip").length,
    neitherPairs: feedback.filter(f => f.choice === "neither").length,
    epochs: 0, initialLoss: null, finalLoss: null, trainingAccuracy: null,
  };
  if (!pairs.length) return { model: null, metrics, trainedImageIds, pairCount: 0 };
  const epochs = boundedInteger(options.epochs, 180, 1, 1000);
  const learningRate = boundedNumber(options.learningRate, 0.025, 0.0001, 0.1);
  const l2 = boundedNumber(options.l2, 0.001, 0, 0.1);
  const model = createPreferenceModel(pairs[0].left.length, channel, options.hiddenSize, options.seed);
  const firstMoment = zeros(model), secondMoment = zeros(model);
  let previousYield = Date.now();
  for (let epoch = 1; epoch <= epochs; epoch++) {
    abortIfRequested(options.signal);
    const { loss, gradient } = objective(model, pairs, l2);
    checkLoss(loss);
    if (epoch === 1) metrics.initialLoss = loss;
    const beta1Correction = 1 - 0.9 ** epoch, beta2Correction = 1 - 0.999 ** epoch;
    for (const key of ["w1", "b1", "w2"] as const) {
      for (let i = 0; i < model[key].length; i++) {
        // Clipping only affects exceptional gradients; normal embeddings are unit vectors.
        const grad = Math.max(-5, Math.min(5, gradient[key][i]));
        firstMoment[key][i] = 0.9 * firstMoment[key][i] + 0.1 * grad;
        secondMoment[key][i] = 0.999 * secondMoment[key][i] + 0.001 * grad * grad;
        model[key][i] -= learningRate * (firstMoment[key][i] / beta1Correction) /
          (Math.sqrt(secondMoment[key][i] / beta2Correction) + 1e-8);
      }
    }
    if (epoch === 1 || epoch === epochs || Date.now() - previousYield >= 12) {
      options.onProgress?.({ epoch, epochs, loss });
      await yieldToBrowser();
      previousYield = Date.now();
    }
  }
  abortIfRequested(options.signal);
  model.trainedPairs = pairs.length;
  metrics.epochs = epochs;
  metrics.finalLoss = objective(model, pairs, l2).loss;
  checkLoss(metrics.finalLoss);
  metrics.trainingAccuracy = evaluateScores(pairs, vector => forward(model, vector).score).accuracy;
  return { model, metrics, trainedImageIds, pairCount: pairs.length };
}

function stableHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

/**
 * Fixed, label-independent image split. Both images of every test pair are
 * absent from training. Cross-partition pairs are discarded. This needs at
 * least 7 images, 4 training comparisons and 2 test comparisons; otherwise null.
 */
export function createImageHoldout(features: FeatureMap, input: unknown, channel: PreferenceChannel): HoldoutSplit | null {
  const normalized = prepareFeatures(features);
  const feedback = sanitizeFeedback(input, normalized).filter(f => f.channel === channel && (f.choice === "left" || f.choice === "right"));
  const ids = Object.keys(normalized).sort((a, b) => stableHash(a) - stableHash(b) || a.localeCompare(b));
  if (ids.length < 7) return null;
  const testSize = Math.max(3, Math.floor(ids.length * 0.3));
  const testImageIds = ids.slice(0, testSize), trainImageIds = ids.slice(testSize);
  const heldOut = new Set(testImageIds);
  const trainFeedback: Feedback[] = [], testFeedback: Feedback[] = [];
  let excludedCrossPairs = 0;
  for (const f of feedback) {
    const leftHeld = heldOut.has(f.leftId), rightHeld = heldOut.has(f.rightId);
    if (leftHeld && rightHeld) testFeedback.push(f);
    else if (!leftHeld && !rightHeld) trainFeedback.push(f);
    else excludedCrossPairs++;
  }
  if (trainFeedback.length < 4 || testFeedback.length < 2) return null;
  return { method: "image-disjoint", trainImageIds, testImageIds, trainFeedback, testFeedback, excludedCrossPairs };
}

async function trainLinear(pairs: PreparedPair[], options: TrainingOptions): Promise<number[]> {
  const weights = new Array<number>(pairs[0].left.length).fill(0);
  const first = weights.slice(), second = weights.slice();
  const epochs = boundedInteger(options.epochs, 180, 1, 1000);
  const learningRate = boundedNumber(options.learningRate, 0.025, 0.0001, 0.1);
  const l2 = boundedNumber(options.l2, 0.001, 0, 0.1);
  let previousYield = Date.now();
  for (let epoch = 1; epoch <= epochs; epoch++) {
    abortIfRequested(options.signal);
    const gradient = weights.map(w => l2 * w);
    for (const pair of pairs) {
      let difference = 0;
      for (let d = 0; d < weights.length; d++) difference += weights[d] * (pair.left[d] - pair.right[d]);
      const delta = (sigmoid(difference) - pair.target) / pairs.length;
      for (let d = 0; d < weights.length; d++) gradient[d] += delta * (pair.left[d] - pair.right[d]);
    }
    for (let d = 0; d < weights.length; d++) {
      first[d] = 0.9 * first[d] + 0.1 * gradient[d];
      second[d] = 0.999 * second[d] + 0.001 * gradient[d] * gradient[d];
      weights[d] -= learningRate * (first[d] / (1 - 0.9 ** epoch)) / (Math.sqrt(second[d] / (1 - 0.999 ** epoch)) + 1e-8);
    }
    if (Date.now() - previousYield >= 12) { await yieldToBrowser(); previousYield = Date.now(); }
  }
  abortIfRequested(options.signal);
  return weights;
}

/**
 * Trains fresh evaluation-only models. The deployed/final model trained on all
 * feedback is never used here. No threshold or hyperparameter is selected from
 * the test responses. Sparse data returns null rather than a fabricated score.
 */
export async function evaluatePreferenceModel(
  features: FeatureMap, input: unknown, channel: PreferenceChannel, options: TrainingOptions = {},
): Promise<PreferenceEvaluation | null> {
  abortIfRequested(options.signal);
  const normalized = prepareFeatures(features);
  const split = createImageHoldout(normalized, input, channel);
  if (!split) return null;
  const train = toPairs(normalized, split.trainFeedback), test = toPairs(normalized, split.testFeedback);
  const { model } = await trainPreferenceModel(normalized, split.trainFeedback, channel, options);
  if (!model) return null;
  const weights = await trainLinear(train, options);
  return {
    method: "image-disjoint", trainImageIds: split.trainImageIds, testImageIds: split.testImageIds,
    trainPairs: train.length, testPairs: test.length, excludedCrossPairs: split.excludedCrossPairs,
    mlp: evaluateScores(test, vector => forward(model, vector).score),
    linear: evaluateScores(test, vector => weights.reduce((sum, w, i) => sum + w * vector[i], 0)),
    note: "按图片留出的小样本探索评估；不是个人审美准确率，不能代表新用户或真实穿搭场景。",
  };
}
