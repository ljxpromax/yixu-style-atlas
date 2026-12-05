"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight, BrainCircuit, Check, Heart, ImagePlus, LoaderCircle, RotateCcw, Shirt, Trash2, X } from "lucide-react";
import { LOOKS } from "./lib/style-model";
import { sanitizeFeedback, scorePreference, hiddenRepresentation, type Feedback, type PreferenceChannel, type PreferenceChoice, type TrainingResult } from "./lib/preference-mlp";
import { runPreferenceJob } from "./lib/preference-job";
import { extractImageEmbedding, prepareVisualEncoder, scheduleVisualEncoderDisposal, VISUAL_MODEL_INFO, type EncoderProgress } from "./lib/visual-encoder";
import { readLearning, writeLearning, type StoredReference } from "./lib/learning-storage";
import { isDesktop } from "./lib/desktop-environment";
import { projectLatent } from "./lib/latent-map";
import { PREFERENCE_CHANNELS, rankingSignature, restoreRankings, type LearnedRankings, type StoredRankings } from "./lib/preference-rankings";
import { getGarmentImage } from "./lib/storage";
import { WardrobePicker } from "./wardrobe-picker";

type Reference = { id: string; name: string; image: string; embedding: number[]; custom?: boolean };
type CustomReference = Reference & { custom: true; photo: Blob } & Pick<StoredReference, "sourceDigest" | "photoDigest">;
type TrainingJob = { controller: AbortController; referenceIds: string[] };
type ImportSource = { name: string; read: () => Blob | Promise<Blob> };
type ImportProgress = { index: number; total: number; name: string };
const DIM = VISUAL_MODEL_INFO.dimensions;
const MAX_CUSTOM = 32;
const isVector = (value: unknown): value is number[] => Array.isArray(value) && value.length === DIM && value.every(n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1.001) && Math.hypot(...value) > .99 && Math.hypot(...value) < 1.01;
const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort());
const label = (channel: PreferenceChannel) => channel === "wear" ? "愿意穿" : "喜欢看";

function fixtureRevision(data: string) {
  let hash = 2166136261;
  for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
  return `${data.length}-${hash >>> 0}`;
}

const isDigest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function referenceFromPhoto({ id, name, image, embedding, sourceDigest, photoDigest }: StoredReference): CustomReference {
  return {
    id, name: name.slice(0, 60), image: URL.createObjectURL(image), embedding, custom: true, photo: image,
    ...(isDigest(sourceDigest) && { sourceDigest }),
    ...(isDigest(photoDigest) && { photoDigest }),
  };
}

async function digestPhoto(photo: Blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await photo.arrayBuffer());
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function choosePair(references: Reference[], feedback: Feedback[], channel: PreferenceChannel): [Reference, Reference] | null {
  const history = feedback.filter(f => f.channel === channel);
  const seen = new Set(history.map(f => pairKey(f.leftId, f.rightId)));
  const exposure = new Map<string, number>();
  history.forEach(f => [f.leftId, f.rightId].forEach(id => exposure.set(id, (exposure.get(id) ?? 0) + 1)));
  let best: [Reference, Reference] | null = null, cost = Infinity;
  for (let i = 0; i < references.length; i++) for (let j = i + 1; j < references.length; j++) {
    const a = references[i], b = references[j];
    if (seen.has(pairKey(a.id, b.id))) continue;
    const value = (exposure.get(a.id) ?? 0) + (exposure.get(b.id) ?? 0);
    if (value < cost) { best = history.length % 2 ? [b, a] : [a, b]; cost = value; }
  }
  return best;
}

async function readReference(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("这张图片无法读取。")); image.src = url;
    });
    if (img.naturalWidth < 32 || img.naturalHeight < 32 || img.naturalWidth * img.naturalHeight > 30_000_000) throw new Error("请选择至少 32 像素、不超过 3000 万像素的图片。");
    const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas"); canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d"); if (!ctx) throw new Error(isDesktop() ? "软件暂时无法处理这张图片。" : "此浏览器暂不支持图片处理。");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(photo => photo ? resolve(photo) : reject(new Error("无法处理这张图片。")), "image/jpeg", .88);
    });
  } finally { URL.revokeObjectURL(url); }
}

export default function PreferenceLab() {
  const [base, setBase] = useState<Reference[]>([]), [custom, setCustom] = useState<CustomReference[]>([]);
  const [feedback, setFeedback] = useState<Feedback[]>([]), [channel, setChannel] = useState<PreferenceChannel>("wear");
  const [ready, setReady] = useState(false), [loadError, setLoadError] = useState("");
  const [error, setError] = useState(""), [storageError, setStorageError] = useState(""), [status, setStatus] = useState("");
  const [learned, setLearned] = useState<LearnedRankings>({});
  const [featureRevision, setFeatureRevision] = useState("");
  const [training, setTraining] = useState(false), [trainProgress, setTrainProgress] = useState(0);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [encoderProgress, setEncoderProgress] = useState<EncoderProgress | null>(null);
  const [prewarming, setPrewarming] = useState(false);
  const [undo, setUndo] = useState<Feedback[] | null>(null), [reset, setReset] = useState(false);
  const [review, setReview] = useState<Feedback | null>(null), [wardrobePicker, setWardrobePicker] = useState(false);
  const trainingJob = useRef<TrainingJob | null>(null), encodeAbort = useRef<AbortController | null>(null);
  const prewarmAbort = useRef<AbortController | null>(null), prewarmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const photoUrls = useRef(new Set<string>()), storageReadable = useRef(false);
  const savedRankings = useRef<LearnedRankings | undefined>(undefined);
  const restoredProfile = useRef<{ feedback: Feedback[]; custom: CustomReference[] } | undefined>(undefined);
  const references = useMemo(() => [...base, ...custom], [base, custom]);
  const features = useMemo(() => Object.fromEntries(references.map(r => [r.id, r.embedding])), [references]);
  const history = useMemo(() => feedback.filter(f => f.channel === channel), [feedback, channel]);
  const validPairs = history.filter(f => f.choice === "left" || f.choice === "right").length;
  const referenceIds = useMemo(() => references.map(item => item.id), [references]);
  const signature = rankingSignature(feedback, referenceIds, channel);
  const active = learned[channel];
  const stale = active && active.signature !== signature;
  const model = active?.result.model ?? null;
  const skipped = history.filter(item => item.choice === "skip");
  const nextPair = useMemo(() => choosePair(references, feedback, channel), [references, feedback, channel]);
  const left = review && references.find(item => item.id === review.leftId);
  const right = review && references.find(item => item.id === review.rightId);
  const pair = left && right ? [left, right] : nextPair;
  const rankedIds = active?.referenceIds;
  const rankedReferences = useMemo(() => references.filter(item => rankedIds?.includes(item.id)), [rankedIds, references]);
  const ranked = useMemo(() => model ? rankedReferences.map(r => ({ ...r, score: scorePreference(model, r.embedding) })).sort((a, b) => b.score - a.score) : [], [model, rankedReferences]);
  const map = useMemo(() => model ? projectLatent(rankedReferences.map(r => hiddenRepresentation(model, r.embedding))) : [], [model, rankedReferences]);

  useEffect(() => {
    const controller = new AbortController(); let alive = true;
    const urls = photoUrls.current;
    void (async () => {
      try {
        const [response, stored] = await Promise.all([
          fetch("/data/look-embeddings.json", { signal: controller.signal }),
          readLearning().then(snapshot => { if (alive) storageReadable.current = true; return snapshot; }).catch(() => {
            if (alive) setStorageError(isDesktop() ? "软件暂不能保存学习数据，本次仍可体验。" : "此浏览器暂不能保存学习数据，本次仍可体验。");
            return null;
          }),
        ]);
        if (!response.ok) throw new Error(isDesktop() ? "图片特征暂时无法读取，请重新打开软件。" : "图片特征暂时无法读取，请刷新重试。");
        const data = await response.json() as { schemaVersion?: number; model?: { revision?: string; dimensions?: number }; items?: { id?: string; image?: string; embedding?: unknown }[] };
        if (data.schemaVersion !== 1 || data.model?.revision !== VISUAL_MODEL_INFO.revision || data.model?.dimensions !== DIM || !Array.isArray(data.items)) throw new Error(isDesktop() ? "图片特征版本不匹配，请重新打开软件。" : "图片特征版本不匹配，请刷新页面。");
        const initial: Reference[] = LOOKS.map(look => {
          const entry = data.items!.find(item => item.id === look.id);
          if (!entry || !isVector(entry.embedding) || entry.image !== `/images/looks/${look.id}.webp`) throw new Error(isDesktop() ? "图片特征不完整，请重新打开软件。" : "图片特征不完整，请刷新重试。");
          return { id: look.id, name: look.name, image: entry.image, embedding: entry.embedding };
        });
        const version = fixtureRevision(JSON.stringify(initial.map(({ id, embedding }) => [id, embedding])));
        if (!alive) return;
        const compatible = stored?.version === 1 && stored.modelRevision === VISUAL_MODEL_INFO.revision;
        const restored = compatible ? stored.custom.slice(0, MAX_CUSTOM).flatMap(item => {
          if (!item || !/^custom-[a-f0-9-]{36}$/.test(item.id) || typeof item.name !== "string" || !item.name.trim() ||
            !(item.image instanceof Blob) || item.image.type !== "image/jpeg" || !item.image.size ||
            item.image.size > 5 * 1024 * 1024 || !isVector(item.embedding)) return [];
          const reference = referenceFromPhoto(item);
          urls.add(reference.image);
          return [reference];
        }) : [];
        const map = Object.fromEntries([...initial, ...restored].map(r => [r.id, r.embedding]));
        const restoredFeedback = compatible ? sanitizeFeedback(stored?.feedback, map) : [];
        const restoredRankings = compatible ? restoreRankings(stored.rankings, version, Object.keys(map), DIM) : {};
        // Loading an old or incompatible profile must not overwrite its saved state.
        restoredProfile.current = { feedback: restoredFeedback, custom: restored };
        savedRankings.current = restoredRankings;
        setFeatureRevision(version);
        setLearned(restoredRankings);
        setBase(initial); setCustom(restored); setFeedback(restoredFeedback); setReady(true);
        if (stored && !compatible) setStatus("视觉模型已更新，请用当前版本重新积累选择。");
      } catch (e) { if (alive && !controller.signal.aborted) setLoadError((e as Error).message); }
    })();
    return () => {
      alive = false;
      controller.abort();
      const job = trainingJob.current;
      trainingJob.current = null;
      job?.controller.abort();
      const activeImport = encodeAbort.current;
      encodeAbort.current = null;
      activeImport?.abort();
      prewarmAbort.current?.abort();
      clearTimeout(prewarmTimer.current);
      if (isDesktop()) scheduleVisualEncoderDisposal();
      urls.forEach(url => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!ready || !storageReadable.current) return;
    const rankings: StoredRankings | undefined = savedRankings.current !== learned ? { version: 1, featureRevision, models: learned } : undefined;
    const restored = restoredProfile.current;
    restoredProfile.current = undefined;
    if (!rankings && restored?.feedback === feedback && restored.custom === custom) return;
    let alive = true;
    const photos = custom.map(({ id, name, photo, embedding, sourceDigest, photoDigest }) => ({ id, name, image: photo, embedding, sourceDigest, photoDigest }));
    void writeLearning({ version: 1, modelRevision: VISUAL_MODEL_INFO.revision, feedback, custom: photos, ...(rankings && { rankings }) }).then(() => {
      if (rankings) savedRankings.current = learned;
    }).catch(() => {
      if (alive) setStorageError(isDesktop() ? "保存未完成，可能是本机存储空间不足。请先导出学习档案。" : "保存未完成，可能是浏览器空间不足。请先导出学习档案。");
    });
    return () => { alive = false; };
  }, [feedback, custom, ready, featureRevision, learned]);

  function warmEncoderOnIntent() {
    if (!isDesktop() || !ready || encodeAbort.current || prewarmAbort.current || prewarmTimer.current != null || custom.length >= MAX_CUSTOM) return;
    prewarmTimer.current = setTimeout(() => {
      prewarmTimer.current = undefined;
      if (encodeAbort.current) return;
      const controller = new AbortController();
      prewarmAbort.current = controller;
      setPrewarming(true);
      void prepareVisualEncoder(setEncoderProgress, controller.signal).catch(() => {
        // A later upload retries loading and reports any persistent failure.
      }).finally(() => {
        if (prewarmAbort.current !== controller) return;
        prewarmAbort.current = null;
        if (!controller.signal.aborted) setPrewarming(false);
      });
    }, 350);
  }

  function answer(choice: PreferenceChoice) {
    if (!pair || training) return;
    setUndo(feedback);
    setFeedback(sanitizeFeedback([...feedback, { leftId: pair[0].id, rightId: pair[1].id, channel, choice, createdAt: Date.now() }], features));
    setReview(null);
    setStatus(choice === "skip" ? "已跳过，不作为训练样本。" : choice === "neither" ? "已记下这次都不喜欢，不将它误判为左右偏好。" : "选择已记录，更新模型后会影响排序。");
  }

  async function train() {
    if (validPairs < 2 || training) return;
    trainingJob.current?.controller.abort();
    const controller = new AbortController();
    const job = { controller, referenceIds };
    trainingJob.current = job;
    setTraining(true); setError(""); setTrainProgress(0);
    let published: TrainingResult | undefined;
    try {
      await runPreferenceJob({ features, feedback, channel }, controller.signal, update => {
        if (trainingJob.current !== job) return;
        if (update.type === "progress") setTrainProgress(update.progress.epoch / update.progress.epochs * 100);
        if (update.type === "trained") {
          published = update.result;
          setLearned(current => ({ ...current, [channel]: { result: update.result, evaluation: null, referenceIds, signature, evaluationState: "running" } }));
          setTraining(false);
          setStatus(`“${label(channel)}”模型已用 ${update.result.pairCount} 组选择更新。`);
        }
        if (update.type === "evaluated") {
          setLearned(current => {
            const result = current[channel];
            return result && result.result === published
              ? { ...current, [channel]: { ...result, evaluation: update.evaluation, evaluationState: "finished" } } : current;
          });
        }
      });
    } catch (e) {
      if (published && trainingJob.current) {
        setLearned(current => {
          const result = current[channel];
          return result && result.result === published && result.evaluationState === "running"
            ? { ...current, [channel]: { ...result, evaluationState: "unavailable" } } : current;
        });
      } else if (!controller.signal.aborted) {
        setError(`训练未完成：${(e as Error).message}`);
      }
    } finally {
      if (trainingJob.current === job) { trainingJob.current = null; setTraining(false); }
    }
  }

  async function importReferences(sources: ImportSource[]) {
    if (!sources.length || encodeAbort.current) return;
    const available = MAX_CUSTOM - custom.length;
    if (available <= 0) { setError(`当前最多保存 ${MAX_CUSTOM} 张自选参考图，请先移除一些。`); return; }
    const controller = new AbortController();
    const { signal } = controller;
    encodeAbort.current = controller;
    const sourceDigests = new Set(custom.flatMap(reference => reference.sourceDigest ?? []));
    let photoDigests: Set<string> | undefined;
    let added = 0;
    let inspected = 0;
    let duplicates = 0;
    const failures: string[] = [];
    setError("");
    try {
      for (const [index, source] of sources.entries()) {
        if (signal.aborted || added >= available) break;
        inspected++;
        setImportProgress({ index: index + 1, total: sources.length, name: source.name });
        setEncoderProgress({ stage: "loading", message: "正在读取图片…" });
        await new Promise(resolve => setTimeout(resolve, 0));
        try {
          signal.throwIfAborted();
          const file = await source.read();
          signal.throwIfAborted();
          if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
            throw new Error("请选择 5 MB 以内的 JPG、PNG 或 WebP 图片。");
          }
          const sourceDigest = await digestPhoto(file);
          signal.throwIfAborted();
          if (sourceDigests.has(sourceDigest)) {
            duplicates++;
            continue;
          }

          const image = await readReference(file);
          signal.throwIfAborted();
          const photoDigest = await digestPhoto(image);
          if (!photoDigests) {
            const savedPhotos = new Set<string>();
            for (const reference of custom) {
              signal.throwIfAborted();
              // Older records only have the processed JPEG.
              savedPhotos.add(reference.photoDigest ?? await digestPhoto(reference.photo));
            }
            photoDigests = savedPhotos;
          }
          signal.throwIfAborted();
          if (photoDigests.has(photoDigest) || photoDigests.has(sourceDigest)) {
            sourceDigests.add(sourceDigest);
            duplicates++;
            continue;
          }

          const embedding = await extractImageEmbedding(image, setEncoderProgress, signal);
          signal.throwIfAborted();
          const reference = referenceFromPhoto({ id: `custom-${crypto.randomUUID()}`, name: source.name, image, embedding, sourceDigest, photoDigest });
          sourceDigests.add(sourceDigest);
          photoDigests.add(photoDigest);
          photoUrls.current.add(reference.image);
          setCustom(current => [...current, reference]);
          added++;
        } catch (error) {
          if (signal.aborted) break;
          failures.push(`${source.name}（${(error as Error).message}）`);
        }
      }
      if (encodeAbort.current !== controller) return;
      const overLimit = sources.length - inspected;
      if (signal.aborted) {
        setStatus(`已取消导入，已添加的 ${added} 张图片已保留。`);
      } else {
        setStatus(`已添加 ${added} 张参考图。${duplicates ? `已跳过 ${duplicates} 张重复图片。` : ""}${overLimit ? `达到 ${MAX_CUSTOM} 张上限，未处理 ${overLimit} 张。` : ""}`);
      }
      if (failures.length) {
        setError(`${failures.length} 张图片未能添加：${failures.slice(0, 3).join("、")}${failures.length > 3 ? "等。" : ""}`);
      }
    } finally {
      if (encodeAbort.current === controller) { encodeAbort.current = null; setImportProgress(null); }
    }
  }

  function removeReference(id: string) {
    const reference = custom.find(item => item.id === id);
    if (reference) { URL.revokeObjectURL(reference.image); photoUrls.current.delete(reference.image); }
    const job = trainingJob.current;
    if (job?.referenceIds.includes(id)) job.controller.abort();
    setLearned(current => Object.fromEntries(PREFERENCE_CHANNELS.flatMap(key => {
      const ranking = current[key];
      return ranking && !ranking.referenceIds.includes(id) ? [[key, ranking]] : [];
    })));
    setReview(null);
    setCustom(current => current.filter(r => r.id !== id)); setFeedback(current => current.filter(f => f.leftId !== id && f.rightId !== id)); setUndo(null); setStatus("已移除图片和相关选择，请重新更新模型。");
  }

  function clearLearning() {
    trainingJob.current?.controller.abort();
    encodeAbort.current?.abort();
    photoUrls.current.forEach(url => URL.revokeObjectURL(url));
    photoUrls.current.clear();
    setFeedback([]); setCustom([]); setLearned({}); setUndo(null); setReview(null); setReset(false); setStatus("学习数据已清空。");
  }

  function cancelAnalysis() {
    if (importProgress) {
      encodeAbort.current?.abort();
      return;
    }
    prewarmAbort.current?.abort();
    setPrewarming(false);
    scheduleVisualEncoderDisposal(0);
  }

  function exportLearning() {
    const models = Object.fromEntries(PREFERENCE_CHANNELS.flatMap(c => {
      const current = learned[c];
      return current?.signature === rankingSignature(feedback, referenceIds, c)
        ? [[c, { signature: current.signature, result: current.result, evaluation: current.evaluation }]] : [];
    }));
    const content = { product: "衣序 · 个人偏好学习", version: 1, exportedAt: new Date().toISOString(), encoder: VISUAL_MODEL_INFO, feedback, references: references.map(({ id, name, embedding, custom }) => ({ id, name, embedding, custom })), models, trainingConfig: { epochs: 180, hiddenSize: 16, learningRate: .025, l2: .001, seed: 18181 }, method: "冻结 FashionSigLIP 特征 + 768→16(tanh)→1 MLP；成对选择 logistic 损失；图片隔离验证；导出不含图片。" };
    const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `衣序-学习档案-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const currentEval = active?.evaluation;
  const referenceName = (id: string) => references.find(r => r.id === id)?.name ?? "已移除图片";
  const uploadDisabled = importProgress !== null || custom.length >= MAX_CUSTOM;
  const maxX = Math.max(.001, ...map.map(p => Math.abs(p[0]))), maxY = Math.max(.001, ...map.map(p => Math.abs(p[1])));
  const mapScale = Math.min(125 / maxX, 90 / maxY);

  return <>
    <section className="page-heading learning-heading"><div><div className="eyebrow"><span/>LEARNING YOUR WAY OF SEEING</div><h1>让每次选择，<br className="mobile-break"/>都成为学习<span>。</span></h1><p>比较两套穿搭，教会模型理解你欣赏什么、愿意穿什么。</p></div><span className="lab-experiment">个人偏好模型 · 实验阶段</span></section>
    <div className="lab-intro"><span><b>01</b> 看两套穿搭</span><ArrowRight size={13}/><span><b>02</b> 跟随直觉选择</span><ArrowRight size={13}/><span><b>03</b> 更新个人模型</span></div>
    {loadError ? <div className="lab-error" role="alert">{loadError}</div> : !ready ? <div className="lab-loading"><LoaderCircle className="spinning"/><p>正在读取视觉特征与本地档案…</p></div> : <>
      {(error || storageError) && <div className="lab-error" role="alert">{error || storageError}</div>}
      <div className="learning-layout"><section className="lab-panel"><div className="lab-panel-head">
        <div><span className="lab-kicker">A SMALL CHOICE, A NEW SIGNAL</span><h2>{channel === "wear" ? "哪一套，你更愿意穿？" : "哪一套，你更喜欢看？"}</h2></div>
        <div className="channel-switch" role="group" aria-label="学习的偏好类型">{PREFERENCE_CHANNELS.map(c => <button key={c} disabled={training} className={c === channel ? "active" : ""} aria-pressed={c === channel} onClick={() => { setChannel(c); setStatus(""); setUndo(null); setReview(null); }}>{c === "wear" ? <Shirt size={13}/> : <Heart size={13}/>} {label(c)}</button>)}</div>
      </div>
        {review && <div className="lab-review"><span>正在复查{review.choice === "skip" ? "跳过的比较" : "已记录的比较"}</span><button className="subtle-button" onClick={() => setReview(null)}>结束复查</button></div>}
        {pair ? <><div className="pair-grid">{pair.map((r, i) => <button key={r.id} className="pair-choice" disabled={training} onClick={() => answer(i === 0 ? "left" : "right")} aria-label={`选择${i === 0 ? "左边" : "右边"}：${r.name}`}><img src={r.image} alt={r.name}/><span><span><strong>{r.name}</strong><small>选这套 · {label(channel)}</small></span><em>{i === 0 ? "A" : "B"}</em></span></button>)}</div><div className="pair-tools"><button disabled={training} onClick={() => answer("neither")}>两套都不喜欢</button><button disabled={training} onClick={() => answer("skip")}>暂时跳过</button></div></> : <div className="lab-empty"><Check size={29}/><h3>这一轮参考图已比较完</h3><p>更新模型查看排序，或在下方加入新的穿搭图片。</p></div>}
        <div className="pair-foot"><span>{history.length} 组已记录 · {validPairs} 组用于学习</span><button disabled={!undo || training} onClick={() => { if (undo) setFeedback(undo); setUndo(null); setReview(null); setStatus("已撤销上一票。"); }}><RotateCcw size={12}/>撤销上一票</button></div>
        {skipped.length > 0 && <button className="subtle-button" disabled={training || !!review} onClick={() => setReview(skipped[0])}>回看已跳过（{skipped.length}）</button>}
        <div className="lab-status" role="status" aria-live="polite">{status}</div>
        <details className="lab-history"><summary>查看最近的选择</summary>
          <ul>{history.slice(-8).reverse().map(f => <li key={pairKey(f.leftId, f.rightId)}>
            <span>{f.choice === "left" || f.choice === "right" ? `更偏向「${referenceName(f.choice === "left" ? f.leftId : f.rightId)}」` : f.choice === "neither" ? "两套都不喜欢" : "跳过"} · {referenceName(f.leftId)} / {referenceName(f.rightId)}</span>
            <button className="subtle-button" disabled={training} onClick={() => setReview(f)}>修改此项</button>
          </li>)}</ul>
          {!history.length && <p>还没有这类选择。</p>}
        </details>
      </section>
      <aside className="lab-panel lab-model-panel"><div><span className="lab-kicker">YOUR LEARNING MODEL</span><h2>偏好正在形成</h2></div><div className="lab-stats"><div className="lab-stat"><b>{validPairs}</b><span>有效比较</span></div><div className="lab-stat"><b>{references.length}</b><span>有视觉特征的图片</span></div></div>
        <div className={`lab-model-state ${model ? "ready" : ""}`}>{training ? "学习你的选择" : stale ? "已有排序 · 待更新" : model ? `已学习 · ${label(channel)}` : "等待第一次训练"}</div>
        <button className="button button-dark lab-train" disabled={validPairs < 2 || training} onClick={() => void train()}>{training ? <LoaderCircle size={16} className="spinning"/> : <BrainCircuit size={17}/>} {training ? "正在更新模型" : model && !stale ? "重新训练此偏好" : "更新我的偏好模型"}</button>
        {training && <><progress className="lab-progress" value={trainProgress} max={100}/><button className="subtle-button" onClick={() => { trainingJob.current?.controller.abort(); setStatus("已取消训练，选择记录仍保留。"); }}>取消训练</button></>}
        <p>{validPairs < 2 ? "先完成两次明确选择即可试跑。更多、多样的反馈有助于检验模型。" : "每一类偏好单独训练。新选择不会自动混入另一类模型。"}</p>
        <div className="lab-evaluation"><b>{stale ? "上次训练的独立验证" : "对新图片的预测"}</b>{currentEval ? <><span>MLP：{currentEval.mlp.correct}/{currentEval.testPairs} 组预测一致</span><br/><span>线性基线：{currentEval.linear.correct}/{currentEval.testPairs} 组预测一致</span><br/><span>独立评估模型留出 {currentEval.testImageIds.length} 张图片；排序模型使用全部有效选择。这是小样本实验，尚不能证明稳定准确。</span></> : active?.evaluationState === "running" ? <><span>正在后台验证。</span><button className="subtle-button" onClick={() => trainingJob.current?.controller.abort()}>取消验证</button></> : active?.evaluationState === "unavailable" ? <span>本次验证未完成，已有的排序可以继续查看。</span> : <span>独立验证需要更多明确选择，至少包括 4 组训练比较和 2 组留出比较。</span>}</div>
        <details className="lab-detail"><summary>模型与训练详情</summary><dl><dt>视觉编码</dt><dd>FashionSigLIP · q8</dd><dt>偏好网络</dt><dd>768 → 16 tanh → 1</dd><dt>训练方式</dt><dd>成对排序 · Adam</dd><dt>运行位置</dt><dd>{isDesktop() ? "此电脑 · 离线运行" : "当前浏览器"}</dd><dt>训练轮数</dt><dd>{active?.result.metrics.epochs ?? "尚未训练"}</dd><dt>训练损失</dt><dd>{active?.result.metrics.finalLoss?.toFixed(4) ?? "—"}</dd><dt>训练选择拟合</dt><dd>{active?.result.metrics.trainingAccuracy != null ? `${Math.round(active.result.metrics.trainingAccuracy * 100)}%` : "—"}</dd></dl><p>拟合度仅描述已见过的选择。验证会另训模型，按图片隔离训练集和验证集，再与线性模型比较。未点击、跳过与“两套都不喜欢”不作为左右排序标签。</p><p><a href="https://huggingface.co/Marqo/marqo-fashionSigLIP" target="_blank" rel="noreferrer">视觉模型来源 ↗</a> · 固定版本 {VISUAL_MODEL_INFO.revision.slice(0, 8)}</p></details>
        <div className="lab-secondary"><button onClick={exportLearning} disabled={training}><ArrowDownToLine size={13}/>导出学习档案</button><button onClick={() => setReset(!reset)} disabled={training}><RotateCcw size={12}/>清空学习</button></div>
        {reset && <div className="lab-reset">将移除两类选择、自选参考图和训练结果，衣橱与原有参考坐标会保留。<div><button disabled={training} onClick={() => setReset(false)}>保留</button><button disabled={training || !!importProgress} onClick={clearLearning}>确认清空</button></div></div>}
      </aside></div>

      <section className="lab-panel lab-wide"><div className="lab-panel-head"><div><span className="lab-kicker">LEARNED FROM YOUR CHOICES</span><h2>模型眼中的风格线索</h2></div><span className="reference-count">{label(channel)} · {stale ? "上次结果 · 待更新" : model ? "当前训练结果" : "等待更新模型"}</span></div>
        {model ? <div className="lab-result-grid"><div><p>{stale ? "这里保留上次训练的排序。更新模型后会纳入新选择或参考图。" : "按模型的相对偏好分数排序；排名不是匹配百分比，也不是合身程度。"}</p><div className="lab-rank-grid">{ranked.slice(0, 3).map((r, i) => <article key={r.id} className="lab-rank-item"><img src={r.image} alt={r.name}/><strong>0{i + 1}</strong><h3>{r.name}</h3><p>相对分数 {r.score.toFixed(2)}</p><small>{active?.result.trainedImageIds.includes(r.id) ? "已参与本次训练" : "未参与本次训练"}</small></article>)}</div></div><div><h3>学习空间</h3><svg className="lab-map" viewBox="0 0 360 280" role="img" aria-label="MLP隐藏层的二维投影，轴没有预设的风格含义"><path d="M30 140H330M180 25V250" stroke="#d8e0cf" strokeDasharray="4 5"/>{map.map((point, i) => { const x = 180 + point[0] * mapScale, y = 140 - point[1] * mapScale; return <g key={rankedReferences[i].id}><circle className={`map-point ${ranked[0]?.id === rankedReferences[i].id ? "top" : ""}`} cx={x} cy={y} r={ranked[0]?.id === rankedReferences[i].id ? 10 : 7}><title>{rankedReferences[i].name}</title></circle><text x={x} y={y + 22} textAnchor="middle">{referenceIds.indexOf(rankedReferences[i].id) + 1}</text></g>; })}<text x="315" y="266" textAnchor="end">投影维度一</text><text x="19" y="21">维度二</text></svg><p className="lab-map-caption">将 MLP 隐藏层做二维 PCA 投影。点号对应下方参考图；平面距离只保留部分表示差异，两个轴不等于“简洁”或“鲜明”。</p></div></div> : <div className="lab-empty"><BrainCircuit size={31}/><h3>{learned[channel] ? "新选择，等待模型消化" : "你的选择，会改变这里的排序"}</h3><p>完成比较并更新模型后，这里展示真实网络输出与学习空间。</p></div>}
      </section>

      <section className="lab-panel lab-wide"><div className="lab-library-head"><div><span className="lab-kicker">MAKE THE REFERENCE LIBRARY YOURS</span><h2>把真实的喜欢，带进来</h2><p>初始 8 张为 AI 参考图。加入更多不同场景的穿搭，让学习材料更接近你的生活。</p></div></div>
        <div className="lab-upload-note">
          <p>可一次选择多张照片，按顺序在此设备提取特征。{isDesktop() ? "桌面版内置视觉模型，支持离线导入。" : "首次分析需下载约 94 MB 模型及运行组件。"}最多添加 {MAX_CUSTOM} 张。</p>
          <div className="lab-import-actions">
            <label className={`lab-upload-button ${uploadDisabled ? "busy" : ""}`} onPointerEnter={warmEncoderOnIntent} onFocus={warmEncoderOnIntent}>
              <ImagePlus size={16}/>添加我的参考图
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploadDisabled} aria-label="添加我的穿搭参考图" onChange={e => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                void importReferences(files.map(file => ({ name: file.name.replace(/\.[^.]+$/, "") || "我的参考图", read: () => file })));
              }}/>
            </label>
            <button className="button button-outline" disabled={uploadDisabled} onClick={() => setWardrobePicker(true)}><Shirt size={16}/>从衣橱选图</button>
          </div>
        </div>
        {(importProgress || prewarming) && <div className="lab-evaluation" role="status">
          {importProgress && <b>正在处理 {importProgress.index} / {importProgress.total} · {importProgress.name}</b>}
          {encoderProgress?.message && <span>{encoderProgress.message}</span>}
          {encoderProgress?.progress != null && <progress className="lab-progress" value={encoderProgress.progress} max={100}/>}
          <button className="subtle-button" onClick={cancelAnalysis}><X size={12}/>{importProgress ? "取消导入" : "取消准备"}</button>
        </div>}
        <div className="lab-gallery">{references.map((r, i) => <div key={r.id}><img src={r.image} alt={r.name} loading="lazy"/><span title={r.name}>{String(i + 1).padStart(2, "0")} · {r.name}</span>{r.custom && <button disabled={training || !!importProgress} onClick={() => removeReference(r.id)} aria-label={`移除参考图${r.name}`}><Trash2 size={12}/></button>}</div>)}</div>
        <p className="lab-footer-note">{isDesktop() ? "选择与自选图片保存在此电脑的软件数据目录，和网页版分开。" : "选择与自选图片保存在当前浏览器，清除浏览器数据会移除它们。"}导出包含特征、选择与训练权重，不包含图片。原有“参考坐标”仍基于人工标注，用来解释风格，未混作神经网络输出。</p>
      </section>
      {wardrobePicker && <WardrobePicker purpose="learning" onClose={() => setWardrobePicker(false)} onPick={item => {
        setWardrobePicker(false);
        void importReferences([{ name: item.name, read: () => getGarmentImage(item.id) }]);
      }}/>}
    </>}
  </>;
}
