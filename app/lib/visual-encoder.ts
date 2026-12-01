import { isDesktop } from './desktop-environment';
/** Local image inference; only model files are downloaded. User image bytes are never uploaded. */
export const VISUAL_MODEL_INFO = {
  id: "Marqo/marqo-fashionSigLIP",
  revision: "c56244cc94f92419e8369fa71efdaf403b124ce8",
  dtype: "q8",
  dimensions: 768,
  normalization: "l2",
  library: "@huggingface/transformers@3.8.1",
  weightsBytes: 93_973_443,
} as const;

export type EncoderProgress = {
  stage: "loading" | "download" | "initializing" | "ready" | "encoding";
  message: string;
  progress?: number;
  loaded?: number;
  total?: number;
};
type ProgressListener = (progress: EncoderProgress) => void;
type Transformers = typeof import("@huggingface/transformers");
type Encoder = {
  model: Awaited<ReturnType<Transformers["SiglipVisionModel"]["from_pretrained"]>>;
  processor: Awaited<ReturnType<Transformers["AutoProcessor"]["from_pretrained"]>>;
  RawImage: Transformers["RawImage"];
};
let pending: Promise<Encoder> | null = null;
const listeners = new Set<ProgressListener>();
let queue: Promise<unknown> = Promise.resolve();
let lastProgress: EncoderProgress | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
let disposing: Promise<unknown[]> | undefined;

function emit(progress: EncoderProgress) {
  lastProgress = progress;
  listeners.forEach(listener => listener(progress));
}

function abortError() {
  return new DOMException("已取消等待视觉模型。", "AbortError");
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

/** Cancels the caller's wait. Transformers.js does not expose cancellation of its internal downloads. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(abortError()); };
    signal.addEventListener("abort", abort, { once: true });
    promise.then(value => { signal.removeEventListener("abort", abort); resolve(value); }, error => { signal.removeEventListener("abort", abort); reject(error); });
  });
}

function loadEncoder(): Promise<Encoder> {
  if (pending) return pending;
  pending = (async () => {
    if (disposing) await disposing.catch(() => undefined);
    if (typeof window === "undefined") throw new Error("图片分析需要在浏览器中运行。");
    const desktop = isDesktop();
    emit({ stage: "loading", message: desktop ? "正在加载软件内置的视觉模型，图片在本机分析。" : "首次使用需下载约 94 MB 模型及运行组件，图片留在此设备。" });
    const { AutoProcessor, SiglipVisionModel, RawImage, env } = await import("@huggingface/transformers");
    env.allowLocalModels = desktop;
    env.allowRemoteModels = !desktop;
    if (desktop) {
      env.localModelPath = '/models/';
      env.backends.onnx.wasm!.wasmPaths = 'yixu://app/wasm/';
      env.useBrowserCache = false;
    }
    // Single-thread WASM works without cross-origin isolation headers and without a GPU.
    env.backends.onnx.wasm!.numThreads = 1;
    const progress_callback = (event: unknown) => {
      if (!event || typeof event !== "object") return;
      const value = event as { status?: string; file?: string; progress?: number; loaded?: number; total?: number };
      if (!value.file?.endsWith(".onnx")) return;
      if (value.status === "progress") {
        emit({ stage: "download", message: desktop ? "正在读取内置视觉模型，图片在本机分析。" : "正在下载视觉模型；不会上传你的照片。", progress: typeof value.progress === "number" ? Math.max(0, Math.min(100, value.progress)) : undefined, loaded: value.loaded, total: value.total });
      } else if (value.status === "done") {
        emit({ stage: "initializing", message: "正在初始化视觉模型…" });
      }
    };
    const options = { revision: VISUAL_MODEL_INFO.revision, progress_callback };
    const processor = await AutoProcessor.from_pretrained(VISUAL_MODEL_INFO.id, options);
    const model = await SiglipVisionModel.from_pretrained(VISUAL_MODEL_INFO.id, { ...options, dtype: "q8", device: "wasm" });
    emit({ stage: "ready", message: "视觉模型已就绪。", progress: 100 });
    return { model, processor, RawImage };
  })().catch(error => { pending = null; lastProgress = null; throw error; });
  return pending;
}

async function withEncoder<T>(
  action: (encoder: Encoder, listener: ProgressListener) => T | Promise<T>,
  onProgress?: ProgressListener, signal?: AbortSignal,
): Promise<T> {
  checkAbort(signal);
  clearTimeout(releaseTimer);
  const listener: ProgressListener = progress => { if (!signal?.aborted) onProgress?.(progress); };
  listeners.add(listener);
  try {
    if (lastProgress) listener(lastProgress);
    const encoder = await abortable(loadEncoder(), signal);
    checkAbort(signal);
    return await action(encoder, listener);
  } finally {
    listeners.delete(listener);
    if (isDesktop() && !listeners.size) scheduleVisualEncoderDisposal(signal?.aborted ? 0 : undefined);
  }
}

export function prepareVisualEncoder(onProgress?: ProgressListener, signal?: AbortSignal): Promise<void> {
  return withEncoder(() => undefined, onProgress, signal);
}

export async function extractImageEmbedding(imageBlob: Blob, onProgress?: ProgressListener, signal?: AbortSignal): Promise<number[]> {
  if (!/^image\/(?:jpeg|png|webp)$/i.test(imageBlob.type) || imageBlob.size === 0 || imageBlob.size > 5 * 1024 * 1024) {
    throw new Error("请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片。");
  }
  return withEncoder((encoder, listener) => {
    const task = queue.catch(() => undefined).then(async () => {
      checkAbort(signal);
      listener({ stage: "encoding", message: "正在本地提取图片特征…" });
      const image = await encoder.RawImage.read(imageBlob);
      if (image.width < 32 || image.height < 32 || image.width * image.height > 30_000_000) throw new Error("图片尺寸需要至少 32 像素，且不超过 3000 万像素。");
      const inputs = await encoder.processor(image);
      checkAbort(signal);
      const output = await encoder.model(inputs);
      checkAbort(signal);
      const tensor = output.image_embeds;
      const vector = Array.from(tensor.data as Float32Array, Number);
      const norm = Math.hypot(...vector);
      if (vector.length !== VISUAL_MODEL_INFO.dimensions || !vector.every(Number.isFinite) || !Number.isFinite(norm) || norm <= 0) throw new Error("视觉模型返回了无效特征，请重试。");
      return vector.map(value => value / norm);
    });
    queue = task.then(() => undefined, () => undefined);
    return abortable(task, signal);
  }, onProgress, signal);
}

/** Active requests keep the session alive. A new request can cancel a pending release. */
export function scheduleVisualEncoderDisposal(delay = 120_000) {
  clearTimeout(releaseTimer);
  if (pending && !listeners.size) {
    releaseTimer = setTimeout(() => { void disposeVisualEncoder().catch(() => undefined); }, delay);
  }
}

async function disposeVisualEncoder(): Promise<void> {
  const current = pending;
  const work = queue;
  if (!current || listeners.size) return;
  await work;
  const encoder = await current.catch(() => null);
  if (pending !== current || queue !== work || listeners.size) return;
  pending = null;
  lastProgress = null;
  disposing = encoder?.model.dispose();
  try { await disposing; }
  finally { disposing = undefined; }
}
