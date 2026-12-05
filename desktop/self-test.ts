import { extractImageEmbedding, prepareVisualEncoder, VISUAL_MODEL_INFO } from "../app/lib/visual-encoder";
import { runPreferenceJob } from "../app/lib/preference-job";
import { scorePreference, type Feedback, type TrainingResult } from "../app/lib/preference-mlp";
import { readLearning, writeLearning } from "../app/lib/learning-storage";
import { rankingSignature, restoreRankings, type StoredRankings } from "../app/lib/preference-rankings";
import { verifyWardrobe } from "./wardrobe-self-test";

async function verifyLearningMigration(image: Blob, embedding: number[], feedback: Feedback[], trained: TrainingResult, libraryIds: string[]) {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", .88);
  const revision = VISUAL_MODEL_INFO.revision;
  const ids = ["custom-00000000-0000-0000-0000-000000000002", "custom-00000000-0000-0000-0000-000000000001"];
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("yixu-learning-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("profile").put({
      version: 1, modelRevision: revision, feedback,
      custom: ids.map(id => ({ id, image: dataUrl, name: "旧版参考图", embedding })),
    }, "current");
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });

  const migrated = await readLearning();
  if (!migrated || migrated.modelRevision !== revision || migrated.feedback.length !== 2 ||
    migrated.rankings !== undefined ||
    migrated.custom.map(item => item.id).join() !== ids.join() ||
    !migrated.custom.every(item => item.image instanceof Blob && item.image.type === "image/jpeg")) {
    throw new Error("Legacy feedback or photos were not migrated in order");
  }
  const original = await (await fetch(dataUrl)).blob();
  const restored = new Uint8Array(await migrated.custom[0].image.arrayBuffer());
  const expected = new Uint8Array(await original.arrayBuffer());
  if (restored.length !== expected.length || !restored.every((byte, index) => byte === expected[index])) {
    throw new Error("Migrated photo bytes differ");
  }
  const { rankings: _previous, ...profile } = migrated;
  const referenceIds = [...libraryIds, ...ids];
  const featureRevision = "fixture-v1";
  const signature = rankingSignature(feedback, referenceIds, "wear");
  const ranking = { signature, referenceIds, result: trained, evaluation: null, evaluationState: "finished" as const };
  const rankings: StoredRankings = { version: 1, featureRevision, models: { wear: ranking } };
  await writeLearning({ ...profile, rankings });
  const edited: Feedback[] = [{ ...feedback[0], choice: "right" }, feedback[1]];
  const skipped: Feedback[] = [...feedback, { leftId: ids[0], rightId: ids[1], channel: "wear", choice: "skip", createdAt: 3 }];
  if (rankingSignature(skipped, referenceIds, "wear") !== signature ||
    rankingSignature(edited, referenceIds, "wear") === signature) throw new Error("Ranking freshness used non-training input or ignored revised labels");
  await writeLearning({ ...profile, feedback: skipped });
  const rankAfterVote = await readLearning();
  if (restoreRankings(rankAfterVote?.rankings, featureRevision, referenceIds, embedding.length).wear?.signature !== signature ||
    restoreRankings(rankAfterVote?.rankings, "new-dataset", referenceIds, embedding.length).wear) {
    throw new Error("Stored model did not survive a profile update or a changed feature set accepted old weights");
  }
  const badResult = { ...trained, model: { ...trained.model, b1: [NaN] } };
  const malformed = { ...rankings, models: { wear: { ...ranking, result: badResult } } };
  if (restoreRankings(malformed, featureRevision, referenceIds, embedding.length).wear) throw new Error("Invalid weights were restored");
  const vote = writeLearning({ ...profile, feedback: [] });
  const remove = writeLearning({ ...profile, custom: profile.custom.slice(1) });
  const final = await readLearning();
  await Promise.all([vote, remove]);
  if (final?.feedback.length !== 2 || final.custom.length !== 1 || final.custom[0].id !== ids[1]) {
    throw new Error("Queued updates were not persisted in order");
  }
  if (restoreRankings(final.rankings, featureRevision, [...libraryIds, ids[1]], embedding.length).wear) {
    throw new Error("Stored ranking retained a removed photo");
  }
  await writeLearning({ ...profile, feedback: [], custom: [], rankings: { ...rankings, models: {} } });
  const cleared = await readLearning();
  if (!cleared || cleared.feedback.length || cleared.custom.length ||
    restoreRankings(cleared.rankings, featureRevision, referenceIds, embedding.length).wear) {
    throw new Error("Reset did not clear the learning data and ranking");
  }
}

export async function runSelfTest() {
  const response = await fetch("/data/look-embeddings.json");
  if (!response.ok) throw new Error("Bundled embeddings unavailable");
  const data = await response.json() as { items: { id: string; image: string; embedding: number[] }[] };
  const image = await (await fetch(data.items[0].image)).blob();
  let ready = false;
  const prewarmStarted = performance.now();
  await prepareVisualEncoder(progress => { ready ||= progress.stage === "ready"; });
  const prewarmMs = performance.now() - prewarmStarted;
  if (!ready) throw new Error("Visual warm-up did not report ready");
  const encodingStarted = performance.now();
  const embedding = await extractImageEmbedding(image);
  const encodingMs = performance.now() - encodingStarted;
  const cosine = embedding.reduce((sum, value, index) => sum + value * data.items[0].embedding[index], 0);
  if (embedding.length !== 768 || cosine < .98) throw new Error(`Offline model result mismatch: ${cosine}`);

  const features = Object.fromEntries(data.items.map(item => [item.id, item.embedding]));
  const feedback: Feedback[] = [
    { leftId: data.items[0].id, rightId: data.items[1].id, channel: "wear", choice: "left", createdAt: 1 },
    { leftId: data.items[2].id, rightId: data.items[3].id, channel: "wear", choice: "right", createdAt: 2 },
  ];
  const result: { trained?: TrainingResult; evaluated?: boolean } = {};
  const job = { features, feedback, channel: "wear" as const };
  await runPreferenceJob(job, new AbortController().signal, update => {
    if (update.type === "trained") result.trained = update.result;
    if (update.type === "evaluated") result.evaluated = Boolean(result.trained);
  });
  const trained = result.trained;
  if (!trained?.model || !result.evaluated ||
    scorePreference(trained.model, data.items[0].embedding) <= scorePreference(trained.model, data.items[1].embedding)) {
    throw new Error("Worker did not publish rankings before validation");
  }
  const controller = new AbortController();
  let cancelled = false;
  try {
    await runPreferenceJob(job, controller.signal, () => controller.abort());
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    cancelled = true;
  }
  if (!cancelled) throw new Error("Training worker did not cancel");

  await verifyLearningMigration(image, embedding, feedback, trained, Object.keys(features));
  const wardrobe = await verifyWardrobe();
  const service = await (await fetch("/api/try-on")).json() as { configured: boolean };
  if (service.configured !== false) throw new Error("Unexpected try-on status");
  return {
    ok: true, embeddingDimensions: embedding.length, cosineWithPrecomputed: cosine,
    trainingPairs: trained.pairCount, trainingLoss: trained.metrics.finalLoss,
    workerRankingFirst: true, workerCancelled: true, legacyMigration: true, persistence: true, rankingPersistence: true, wardrobe,
    prewarmMs, encodingMs, tryOnUnconfigured: true, offline: true,
  };
}
