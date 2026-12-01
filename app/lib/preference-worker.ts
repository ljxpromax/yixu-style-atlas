import {
  evaluatePreferenceModel,
  trainPreferenceModel,
  type FeatureMap,
  type Feedback,
  type PreferenceChannel,
  type PreferenceEvaluation,
  type TrainingProgress,
  type TrainingResult,
} from "./preference-mlp";

export type PreferenceJob = { features: FeatureMap; feedback: Feedback[]; channel: PreferenceChannel };
export type PreferenceUpdate =
  | { type: "progress"; progress: TrainingProgress }
  | { type: "trained"; result: TrainingResult }
  | { type: "evaluated"; evaluation: PreferenceEvaluation | null }
  | { type: "error"; message: string };

const options = { epochs: 180, hiddenSize: 16 };

self.addEventListener("message", async (event: MessageEvent<PreferenceJob>) => {
  const send = (update: PreferenceUpdate) => self.postMessage(update);
  const { features, feedback, channel } = event.data;
  try {
    const result = await trainPreferenceModel(features, feedback, channel, {
      ...options,
      onProgress: progress => send({ type: "progress", progress }),
    });
    if (!result.model) throw new Error("还需要至少两次明确的左右选择。");
    send({ type: "trained", result });
    const evaluation = await evaluatePreferenceModel(features, feedback, channel, options);
    send({ type: "evaluated", evaluation });
  } catch (error) {
    send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
}, { once: true });
