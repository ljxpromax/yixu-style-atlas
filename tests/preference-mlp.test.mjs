import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FEEDBACK,
  normalizeFeature,
  sanitizeFeedback,
  upsertFeedback,
  undoFeedback,
  createPreferenceModel,
  restorePreferenceModel,
  mlpPairLossAndGradient,
  trainPreferenceModel,
  scorePreference,
  hiddenRepresentation,
  comparePreference,
  createImageHoldout,
  evaluatePreferenceModel,
} from "../app/lib/preference-mlp.ts";

const features = { a: [1, 0, 0], b: [0, 1, 0], c: [0, 0, 1], d: [0.5, 0.2, 0.7] };
function vote(leftId, rightId, choice = "left", channel = "wear", createdAt = 1) {
  return { leftId, rightId, choice, channel, createdAt };
}

test("normalisation rejects malformed, zero, nonfinite and wrong-sized features", () => {
  assert.deepEqual(normalizeFeature([3, 4]), [0.6, 0.8]);
  for (const invalid of [null, {}, [], [0, 0], [1, NaN], [1, Infinity], [1, "2"], [1e9, 2], Array(2049).fill(1)]) {
    assert.equal(normalizeFeature(invalid), null);
  }
  assert.equal(normalizeFeature([1, 2], 3), null);
});

test("feedback restoration canonicalises reversed pairs and keeps the latest answer per channel", () => {
  const restored = sanitizeFeedback([
    vote("a", "b", "left", "wear", 9),
    vote("b", "a", "left", "wear", 2),
    vote("a", "b", "left", "inspire", 3),
    null, 1, {}, vote("a", "a"), vote("x", "a"),
    { ...vote("a", "c"), choice: "invented" },
    { ...vote("a", "c"), createdAt: Infinity },
    { ...vote("a", "c"), createdAt: -1 },
    { ...vote("a", "c"), channel: "unknown" },
  ], features);
  assert.deepEqual(restored, [vote("a", "b", "right", "wear", 2), vote("a", "b", "left", "inspire", 3)]);
  assert.deepEqual(sanitizeFeedback({}), []);
  assert.deepEqual(undoFeedback(restored), [restored[0]]);
  assert.deepEqual(upsertFeedback(restored, vote("b", "a", "skip", "wear", 4)), [restored[1], vote("a", "b", "skip", "wear", 4)]);
});

test("feedback restoration caps retained comparisons and ignores inherited feature properties", () => {
  const many = Array.from({ length: 700 }, (_, i) => vote(`a-${i}`, `b-${i}`, "left", "wear", i));
  assert.equal(sanitizeFeedback(many).length, MAX_FEEDBACK);
  assert.equal(sanitizeFeedback(many)[0].createdAt, 700 - MAX_FEEDBACK);
  const inherited = Object.create({ a: [1, 0] });
  inherited.b = [0, 1];
  assert.deepEqual(sanitizeFeedback([vote("a", "b")], inherited), []);
});

test("analytic backpropagation matches central finite differences for every trainable parameter", () => {
  const model = createPreferenceModel(3, "wear", 4, 19);
  const left = [0.4, -0.2, 0.8], right = [-0.7, 0.5, 0.1];
  for (const preferredLeft of [true, false]) {
    const { gradient } = mlpPairLossAndGradient(model, left, right, preferredLeft, 0.013);
    const epsilon = 1e-5;
    for (const key of ["w1", "b1", "w2"]) {
      for (let i = 0; i < model[key].length; i++) {
        const original = model[key][i];
        model[key][i] = original + epsilon;
        const positive = mlpPairLossAndGradient(model, left, right, preferredLeft, 0.013).loss;
        model[key][i] = original - epsilon;
        const negative = mlpPairLossAndGradient(model, left, right, preferredLeft, 0.013).loss;
        model[key][i] = original;
        const numerical = (positive - negative) / (2 * epsilon);
        assert.ok(Math.abs(numerical - gradient[key][i]) < 1e-7, `${key}[${i}]: ${numerical} vs ${gradient[key][i]}`);
      }
    }
  }
});

test("reused images contribute the same batch gradient in both comparison positions", async () => {
  const options = { epochs: 1, hiddenSize: 4, seed: 19, l2: 0.013, learningRate: 0.025 };
  const initial = createPreferenceModel(3, "wear", options.hiddenSize, options.seed);
  const comparisons = [vote("a", "b"), vote("b", "c", "right"), vote("a", "d", "right"), vote("b", "d")];
  const individual = comparisons.map(({ leftId, rightId, choice }) =>
    mlpPairLossAndGradient(initial, features[leftId], features[rightId], choice === "left", options.l2),
  );
  const { model, metrics } = await trainPreferenceModel(features, comparisons, "wear", options);
  assert.ok(model);
  const averageLoss = individual.reduce((sum, { loss }) => sum + loss, 0) / comparisons.length;
  assert.ok(Math.abs(metrics.initialLoss - averageLoss) < 1e-12);
  for (const key of ["w1", "b1", "w2"]) {
    for (const [index, weight] of initial[key].entries()) {
      const gradient = individual.reduce((sum, pair) => sum + pair.gradient[key][index], 0) / comparisons.length;
      const expected = weight - options.learningRate * gradient / (Math.abs(gradient) + 1e-8);
      assert.ok(Math.abs(model[key][index] - expected) < 1e-12, `${key}[${index}]`);
    }
  }
});

test("neither, skipped, missing and malformed pairs never create a preference target", async () => {
  const result = await trainPreferenceModel(features, [vote("a", "b", "neither"), vote("a", "c", "skip"), vote("x", "b")], "wear");
  assert.equal(result.model, null);
  assert.deepEqual(result.trainedImageIds, []);
  assert.equal(result.pairCount, 0);
  assert.equal(result.metrics.trainingPairs, 0);
  assert.equal(result.metrics.neitherPairs, 1);
  assert.equal(result.metrics.skippedPairs, 1);
  assert.equal(result.metrics.trainingAccuracy, null);
  assert.equal(result.metrics.finalLoss, null);
  const removed = await trainPreferenceModel(features, [vote("a", "b"), vote("b", "a", "skip", "wear", 2)], "wear");
  assert.equal(removed.model, null);
});

test("training learns a relative preference and scoring is invariant to feature magnitude", async () => {
  const progress = [];
  const result = await trainPreferenceModel(features, [vote("a", "b"), vote("a", "c")], "wear", { onProgress: p => progress.push(p) });
  assert.ok(result.model);
  assert.ok(result.metrics.finalLoss < result.metrics.initialLoss);
  assert.equal(result.metrics.trainingAccuracy, 1);
  assert.equal(result.pairCount, 2);
  assert.deepEqual(result.trainedImageIds, ["a", "b", "c"]);
  assert.ok(scorePreference(result.model, features.a) > scorePreference(result.model, features.b));
  assert.ok(Math.abs(scorePreference(result.model, features.a) - scorePreference(result.model, [40, 0, 0])) < 1e-12);
  assert.equal(comparePreference(result.model, features.a, features.a), 0.5);
  assert.ok(comparePreference(result.model, features.a, features.b) > 0.9);
  assert.equal(hiddenRepresentation(result.model, features.a).length, 16);
  assert.ok(hiddenRepresentation(result.model, features.a).every(x => Math.abs(x) <= 1));
  assert.equal(progress[0].epoch, 1);
  assert.equal(progress.at(-1).epoch, progress.at(-1).epochs);
  assert.throws(() => scorePreference(result.model, [1]), /features/);
});

test("independent preference channels and seeded training are reproducible", async () => {
  const wear = [vote("a", "b"), vote("c", "b")];
  const all = [...wear, vote("a", "b", "right", "inspire"), vote("c", "b", "right", "inspire")];
  const first = await trainPreferenceModel(features, wear, "wear", { epochs: 60 });
  const second = await trainPreferenceModel(features, all, "wear", { epochs: 60 });
  const inspire = await trainPreferenceModel(features, all, "inspire", { epochs: 60 });
  assert.deepEqual(first.model, second.model);
  assert.equal(first.model.channel, "wear");
  assert.equal(inspire.model.channel, "inspire");
  assert.ok(scorePreference(first.model, features.a) > scorePreference(first.model, features.b));
  assert.ok(scorePreference(inspire.model, features.a) < scorePreference(inspire.model, features.b));
});

test("the hidden nonlinearity can learn XOR preferences that no linear score can rank", async () => {
  const xorFeatures = { pp: [1, 1], pn: [1, -1], np: [-1, 1], nn: [-1, -1] };
  const choices = [vote("pp", "pn"), vote("pp", "np"), vote("nn", "pn"), vote("nn", "np")];
  const { model, metrics } = await trainPreferenceModel(xorFeatures, choices, "wear", { epochs: 650, hiddenSize: 12, l2: 0.0001, seed: 63 });
  assert.equal(metrics.trainingAccuracy, 1);
  assert.ok(metrics.finalLoss < 0.08, `XOR objective = ${metrics.finalLoss}`);
  for (const positive of ["pp", "nn"]) for (const negative of ["pn", "np"]) {
    assert.ok(scorePreference(model, xorFeatures[positive]) > scorePreference(model, xorFeatures[negative]) + 2);
  }
  // A linear score has identical total score on opposite corners: a
  // strict ranking of BOTH positive corners above BOTH negative is impossible.
});

test("persisted models require exact dimensions and finite bounded parameters", () => {
  const model = createPreferenceModel(3, "wear");
  const restored = restorePreferenceModel(JSON.parse(JSON.stringify(model)));
  assert.deepEqual(restored, model);
  restored.w1[0] += 1;
  assert.notEqual(restored.w1[0], model.w1[0]);
  for (const invalid of [null, {}, { ...model, inputSize: 2049 }, { ...model, hiddenSize: 0 },
    { ...model, w1: [1] }, { ...model, w2: model.w2.map(() => NaN) },
    { ...model, trainedPairs: -1 }, { ...model, seed: Infinity }, { ...model, channel: "other" }]) {
    assert.equal(restorePreferenceModel(invalid), null);
  }
});

function evaluationFixture() {
  const map = {};
  const ids = Array.from({ length: 10 }, (_, i) => `image-${i}`);
  for (let i = 0; i < ids.length; i++) map[ids[i]] = [Math.cos(i * 0.53), Math.sin(i * 0.53), 0.2];
  const feedback = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    feedback.push(vote(ids[i], ids[j], map[ids[i]][0] > map[ids[j]][0] ? "left" : "right", "wear", feedback.length));
  }
  return { map, feedback };
}

test("holdout leaves out entire images and never uses cross-partition or other-channel choices", () => {
  const { map, feedback } = evaluationFixture();
  const split = createImageHoldout(map, feedback, "wear");
  assert.ok(split);
  const trainingImages = new Set(split.trainImageIds);
  const testImages = new Set(split.testImageIds);
  assert.ok(split.trainImageIds.every(id => !testImages.has(id)));
  for (const pair of split.trainFeedback) assert.ok(trainingImages.has(pair.leftId) && trainingImages.has(pair.rightId));
  for (const pair of split.testFeedback) assert.ok(testImages.has(pair.leftId) && testImages.has(pair.rightId));
  assert.equal(split.trainFeedback.length + split.testFeedback.length + split.excludedCrossPairs, feedback.length);
  assert.ok(split.excludedCrossPairs > 0);
  assert.equal(createImageHoldout(map, feedback, "inspire"), null);
  assert.equal(createImageHoldout(map, feedback.slice(0, 1), "wear"), null);
  assert.equal(createImageHoldout(features, [vote("a", "b")], "wear"), null);
});

test("changing held-out labels cannot affect evaluation training data or leak into fitted models", async () => {
  const { map, feedback } = evaluationFixture();
  const split = createImageHoldout(map, feedback, "wear");
  const held = new Set(split.testImageIds);
  const flipped = feedback.map(f => held.has(f.leftId) && held.has(f.rightId)
    ? { ...f, choice: f.choice === "left" ? "right" : "left" } : f);
  const flippedSplit = createImageHoldout(map, flipped, "wear");
  assert.deepEqual(flippedSplit.trainFeedback, split.trainFeedback);
  assert.deepEqual(flippedSplit.trainImageIds, split.trainImageIds);
  const evaluation = await evaluatePreferenceModel(map, feedback, "wear", { epochs: 80 });
  const changedEvaluation = await evaluatePreferenceModel(map, flipped, "wear", { epochs: 80 });
  assert.equal(evaluation.method, "image-disjoint");
  assert.equal(evaluation.testPairs, split.testFeedback.length);
  for (const key of ["mlp", "linear"]) {
    assert.ok(evaluation[key].accuracy >= 0 && evaluation[key].accuracy <= 1);
    assert.ok(Number.isFinite(evaluation[key].logLoss));
    assert.ok(Math.abs(evaluation[key].accuracy + changedEvaluation[key].accuracy - 1) < 1e-12);
  }
  assert.equal(await evaluatePreferenceModel(map, [feedback[0]], "wear"), null);
});

test("training supports cancellation before work and between browser-yield chunks", async () => {
  const early = new AbortController();
  early.abort();
  await assert.rejects(trainPreferenceModel(features, [vote("a", "b")], "wear", { signal: early.signal }), { name: "AbortError" });
  const during = new AbortController();
  await assert.rejects(trainPreferenceModel(features, [vote("a", "b")], "wear", {
    signal: during.signal, onProgress: () => during.abort(),
  }), { name: "AbortError" });
});
