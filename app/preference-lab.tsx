"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight, BrainCircuit, Check, Heart, ImagePlus, LoaderCircle, RotateCcw, Shirt, Trash2, X } from "lucide-react";
import { LOOKS } from "./lib/style-model";
import { sanitizeFeedback, scorePreference, hiddenRepresentation, type Feedback, type PreferenceChannel, type PreferenceChoice, type TrainingResult, type PreferenceEvaluation } from "./lib/preference-mlp";
import { runPreferenceJob } from "./lib/preference-job";
import { extractImageEmbedding, prepareVisualEncoder, scheduleVisualEncoderDisposal, VISUAL_MODEL_INFO, type EncoderProgress } from "./lib/visual-encoder";
import { readLearning, writeLearning, type StoredReference } from "./lib/learning-storage";
import { isDesktop } from "./lib/desktop-environment";
import { projectLatent } from "./lib/latent-map";

type Reference = { id: string; name: string; image: string; embedding: number[]; custom?: boolean };
type CustomReference = Reference & { custom: true; photo: Blob };
type Learned = { signature: string; result: TrainingResult; evaluation: PreferenceEvaluation | null; evaluationState: "running" | "finished" | "unavailable" };
type TrainingJob = { controller: AbortController; channel: PreferenceChannel; signature: string };
const DIM = VISUAL_MODEL_INFO.dimensions;
const MAX_CUSTOM = 32;
const isVector = (value: unknown): value is number[] => Array.isArray(value) && value.length === DIM && value.every(n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1.001) && Math.hypot(...value) > .99 && Math.hypot(...value) < 1.01;
const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort());
const label = (channel: PreferenceChannel) => channel === "wear" ? "愿意穿" : "喜欢看";

function referenceFromPhoto({ id, name, image, embedding }: StoredReference): CustomReference {
  return { id, name: name.slice(0, 60), image: URL.createObjectURL(image), embedding, custom: true, photo: image };
}

function modelSignature(feedback: Feedback[], references: Reference[], channel: PreferenceChannel) {
  return JSON.stringify({ feedback: feedback.filter(item => item.channel === channel), ids: references.map(item => item.id) });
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

async function readReference(file: File): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) throw new Error("请选择 5 MB 以内的 JPG、PNG 或 WebP 图片。");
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
  const [learned, setLearned] = useState<Partial<Record<PreferenceChannel, Learned>>>({});
  const [training, setTraining] = useState(false), [trainProgress, setTrainProgress] = useState(0);
  const [encoding, setEncoding] = useState(false), [encoderProgress, setEncoderProgress] = useState<EncoderProgress | null>(null);
  const [prewarming, setPrewarming] = useState(false);
  const [undo, setUndo] = useState<Feedback[] | null>(null), [reset, setReset] = useState(false);
  const trainingJob = useRef<TrainingJob | null>(null), encodeAbort = useRef<AbortController | null>(null);
  const prewarmAbort = useRef<AbortController | null>(null), prewarmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const photoUrls = useRef(new Set<string>()), storageReadable = useRef(false);
  const references = useMemo(() => [...base, ...custom], [base, custom]);
  const features = useMemo(() => Object.fromEntries(references.map(r => [r.id, r.embedding])), [references]);
  const history = useMemo(() => feedback.filter(f => f.channel === channel), [feedback, channel]);
  const validPairs = history.filter(f => f.choice === "left" || f.choice === "right").length;
  const signature = modelSignature(feedback, references, channel);
  const active = learned[channel]?.signature === signature ? learned[channel] : undefined;
  const model = active?.result.model ?? null;
  const pair = useMemo(() => choosePair(references, feedback, channel), [references, feedback, channel]);
  const ranked = useMemo(() => model ? references.map(r => ({ ...r, score: scorePreference(model, r.embedding) })).sort((a, b) => b.score - a.score) : [], [model, references]);
  const map = useMemo(() => model ? projectLatent(references.map(r => hiddenRepresentation(model, r.embedding))) : [], [model, references]);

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
        setBase(initial); setCustom(restored); setFeedback(compatible ? sanitizeFeedback(stored?.feedback, map) : []); setReady(true);
        if (stored && !compatible) setStatus("视觉模型已更新，请用当前版本重新积累选择。");
      } catch (e) { if (alive && !controller.signal.aborted) setLoadError((e as Error).message); }
    })();
    return () => {
      alive = false;
      controller.abort();
      const job = trainingJob.current;
      trainingJob.current = null;
      job?.controller.abort();
      encodeAbort.current?.abort();
      prewarmAbort.current?.abort();
      clearTimeout(prewarmTimer.current);
      if (isDesktop()) scheduleVisualEncoderDisposal();
      urls.forEach(url => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!ready || !storageReadable.current) return;
    let alive = true;
    const photos = custom.map(({ id, name, photo, embedding }) => ({ id, name, image: photo, embedding }));
    void writeLearning({ version: 1, modelRevision: VISUAL_MODEL_INFO.revision, feedback, custom: photos }).catch(() => {
      if (alive) setStorageError(isDesktop() ? "保存未完成，可能是本机存储空间不足。请先导出学习档案。" : "保存未完成，可能是浏览器空间不足。请先导出学习档案。");
    });
    return () => { alive = false; };
  }, [feedback, custom, ready]);

  useEffect(() => {
    const job = trainingJob.current;
    if (job && job.signature !== modelSignature(feedback, references, job.channel)) job.controller.abort();
  }, [feedback, references]);

  function warmEncoderOnIntent() {
    if (!isDesktop() || !ready || encoding || prewarmAbort.current || prewarmTimer.current != null || custom.length >= MAX_CUSTOM) return;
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
    if (!pair || training || encoding) return;
    setUndo(feedback);
    setFeedback(sanitizeFeedback([...feedback, { leftId: pair[0].id, rightId: pair[1].id, channel, choice, createdAt: Date.now() }], features));
    setStatus(choice === "skip" ? "已跳过，不作为训练样本。" : choice === "neither" ? "已记下这次都不喜欢，不将它误判为左右偏好。" : "选择已记录，更新模型后会影响排序。");
    if (choice === "left" || choice === "right") warmEncoderOnIntent();
  }

  async function train() {
    if (validPairs < 2 || training || encoding) return;
    trainingJob.current?.controller.abort();
    const controller = new AbortController();
    const job = { controller, channel, signature };
    trainingJob.current = job;
    setTraining(true); setError(""); setTrainProgress(0);
    let published: TrainingResult | undefined;
    try {
      await runPreferenceJob({ features, feedback, channel }, controller.signal, update => {
        if (trainingJob.current !== job) return;
        if (update.type === "progress") setTrainProgress(update.progress.epoch / update.progress.epochs * 100);
        if (update.type === "trained") {
          published = update.result;
          setLearned(current => ({ ...current, [channel]: { result: update.result, evaluation: null, signature, evaluationState: "running" } }));
          setTraining(false);
          setStatus(`“${label(channel)}”模型已用 ${update.result.pairCount} 组选择更新。`);
        }
        if (update.type === "evaluated") {
          setLearned(current => {
            const result = current[channel];
            return result?.signature === signature ? { ...current, [channel]: { ...result, evaluation: update.evaluation, evaluationState: "finished" } } : current;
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

  async function addReference(file?: File) {
    if (!file || encoding || training) return;
    if (custom.length >= MAX_CUSTOM) { setError(`当前最多保存 ${MAX_CUSTOM} 张自选参考图，请先移除一些。`); return; }
    const controller = new AbortController(); encodeAbort.current = controller;
    setEncoding(true); setError(""); setEncoderProgress({ stage: "loading", message: "正在读取图片…" });
    try {
      const photo = await readReference(file);
      const embedding = await extractImageEmbedding(photo, setEncoderProgress, controller.signal);
      if (controller.signal.aborted) return;
      const reference = referenceFromPhoto({ id: `custom-${crypto.randomUUID()}`, name: file.name.replace(/\.[^.]+$/, "") || "我的参考图", image: photo, embedding });
      photoUrls.current.add(reference.image);
      setCustom(current => [...current, reference]);
      setUndo(null); setStatus("已提取真实视觉特征。下一组比较会优先包含新的参考图。");
    } catch (e) { if (!controller.signal.aborted) setError(`图片分析未完成：${(e as Error).message}`); }
    finally { if (encodeAbort.current === controller) { encodeAbort.current = null; setEncoding(false); } }
  }

  function removeReference(id: string) {
    const reference = custom.find(item => item.id === id);
    if (reference) { URL.revokeObjectURL(reference.image); photoUrls.current.delete(reference.image); }
    setCustom(current => current.filter(r => r.id !== id)); setFeedback(current => current.filter(f => f.leftId !== id && f.rightId !== id)); setUndo(null); setStatus("已移除图片和相关选择，请重新更新模型。");
  }

  function clearLearning() {
    trainingJob.current?.controller.abort();
    photoUrls.current.forEach(url => URL.revokeObjectURL(url));
    photoUrls.current.clear();
    setFeedback([]); setCustom([]); setLearned({}); setUndo(null); setReset(false); setStatus("学习数据已清空。");
  }

  function cancelAnalysis() {
    if (encoding) {
      encodeAbort.current?.abort();
      setStatus(isDesktop() ? "已取消本次分析；已经开始的本地计算可能仍会在后台完成。" : "已取消分析；已开始的模型下载可能仍会在后台完成。");
      return;
    }
    prewarmAbort.current?.abort();
    setPrewarming(false);
    scheduleVisualEncoderDisposal(0);
  }

  function exportLearning() {
    const models = Object.fromEntries((["wear", "inspire"] as const).flatMap(c => {
      const current = learned[c];
      return current?.signature === modelSignature(feedback, references, c)
        ? [[c, { signature: current.signature, result: current.result, evaluation: current.evaluation }]] : [];
    }));
    const content = { product: "衣序 · 个人偏好学习", version: 1, exportedAt: new Date().toISOString(), encoder: VISUAL_MODEL_INFO, feedback, references: references.map(({ id, name, embedding, custom }) => ({ id, name, embedding, custom })), models, trainingConfig: { epochs: 180, hiddenSize: 16, learningRate: .025, l2: .001, seed: 18181 }, method: "冻结 FashionSigLIP 特征 + 768→16(tanh)→1 MLP；成对选择 logistic 损失；图片隔离验证；导出不含图片。" };
    const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `衣序-学习档案-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const currentEval = active?.evaluation;
  const referenceName = (id: string) => references.find(r => r.id === id)?.name ?? "已移除图片";
  const busy = training || encoding;
  const maxX = Math.max(.001, ...map.map(p => Math.abs(p[0]))), maxY = Math.max(.001, ...map.map(p => Math.abs(p[1])));
  const mapScale = Math.min(125 / maxX, 90 / maxY);

  return <>
    <section className="page-heading learning-heading"><div><div className="eyebrow"><span/>LEARNING YOUR WAY OF SEEING</div><h1>让每次选择，<br className="mobile-break"/>都成为学习<span>。</span></h1><p>比较两套穿搭，教会模型理解你欣赏什么、愿意穿什么。</p></div><span className="lab-experiment">个人偏好模型 · 实验阶段</span></section>
    <div className="lab-intro"><span><b>01</b> 看两套穿搭</span><ArrowRight size={13}/><span><b>02</b> 跟随直觉选择</span><ArrowRight size={13}/><span><b>03</b> 更新个人模型</span></div>
    {loadError ? <div className="lab-error" role="alert">{loadError}</div> : !ready ? <div className="lab-loading"><LoaderCircle className="spinning"/><p>正在读取视觉特征与本地档案…</p></div> : <>
      {(error || storageError) && <div className="lab-error" role="alert">{error || storageError}</div>}
      <div className="learning-layout"><section className="lab-panel"><div className="lab-panel-head"><div><span className="lab-kicker">A SMALL CHOICE, A NEW SIGNAL</span><h2>{channel === "wear" ? "哪一套，你更愿意穿？" : "哪一套，你更喜欢看？"}</h2></div><div className="channel-switch" role="group" aria-label="学习的偏好类型">{(["wear", "inspire"] as const).map(c => <button key={c} disabled={busy} className={c === channel ? "active" : ""} aria-pressed={c === channel} onClick={() => { setChannel(c); setStatus(""); setUndo(null); }}>{c === "wear" ? <Shirt size={13}/> : <Heart size={13}/>} {label(c)}</button>)}</div></div>
        {pair ? <><div className="pair-grid">{pair.map((r, i) => <button key={r.id} className="pair-choice" disabled={busy} onClick={() => answer(i === 0 ? "left" : "right")} aria-label={`选择${i === 0 ? "左边" : "右边"}：${r.name}`}><img src={r.image} alt={r.name}/><span><span><strong>{r.name}</strong><small>选这套 · {label(channel)}</small></span><em>{i === 0 ? "A" : "B"}</em></span></button>)}</div><div className="pair-tools"><button disabled={busy} onClick={() => answer("neither")}>两套都不喜欢</button><button disabled={busy} onClick={() => answer("skip")}>暂时跳过</button></div></> : <div className="lab-empty"><Check size={29}/><h3>这一轮参考图已比较完</h3><p>更新模型查看排序，或在下方加入新的穿搭图片。</p></div>}
        <div className="pair-foot"><span>{history.length} 组已记录 · {validPairs} 组用于学习</span><button disabled={!undo || busy} onClick={() => { if (undo) setFeedback(undo); setUndo(null); setStatus("已撤销上一票。"); }}><RotateCcw size={12}/>撤销上一票</button></div>
        <div className="lab-status" role="status" aria-live="polite">{status}</div>
        <details className="lab-history"><summary>查看最近的选择</summary><ul>{history.slice(-8).reverse().map(f => <li key={pairKey(f.leftId, f.rightId)}>{f.choice === "left" || f.choice === "right" ? `更偏向「${referenceName(f.choice === "left" ? f.leftId : f.rightId)}」` : f.choice === "neither" ? "两套都不喜欢" : "跳过"} · {referenceName(f.leftId)} / {referenceName(f.rightId)}</li>)}</ul>{!history.length && <p>还没有这类选择。</p>}</details>
      </section>
      <aside className="lab-panel lab-model-panel"><div><span className="lab-kicker">YOUR LEARNING MODEL</span><h2>偏好正在形成</h2></div><div className="lab-stats"><div className="lab-stat"><b>{validPairs}</b><span>有效比较</span></div><div className="lab-stat"><b>{references.length}</b><span>有视觉特征的图片</span></div></div>
        <div className={`lab-model-state ${model ? "ready" : ""}`}>{training ? "学习你的选择" : model ? `已学习 · ${label(channel)}` : learned[channel] ? "有新数据，等待更新" : "等待第一次训练"}</div>
        <button className="button button-dark lab-train" disabled={validPairs < 2 || busy} onClick={() => void train()}>{training ? <LoaderCircle size={16} className="spinning"/> : <BrainCircuit size={17}/>} {training ? "正在更新模型" : model ? "重新训练此偏好" : "更新我的偏好模型"}</button>
        {training && <><progress className="lab-progress" value={trainProgress} max={100}/><button className="subtle-button" onClick={() => { trainingJob.current?.controller.abort(); setStatus("已取消训练，选择记录仍保留。"); }}>取消训练</button></>}
        <p>{validPairs < 2 ? "先完成两次明确选择即可试跑。更多、多样的反馈有助于检验模型。" : "每一类偏好单独训练。新选择不会自动混入另一类模型。"}</p>
        <div className="lab-evaluation"><b>对新图片的预测</b>{currentEval ? <><span>MLP：{currentEval.mlp.correct}/{currentEval.testPairs} 组预测一致</span><br/><span>线性基线：{currentEval.linear.correct}/{currentEval.testPairs} 组预测一致</span><br/><span>独立评估模型留出 {currentEval.testImageIds.length} 张图片；排序模型使用全部有效选择。这是小样本实验，尚不能证明稳定准确。</span></> : active?.evaluationState === "running" ? <><span>正在后台验证。</span><button className="subtle-button" onClick={() => trainingJob.current?.controller.abort()}>取消验证</button></> : active?.evaluationState === "unavailable" ? <span>本次验证未完成，已有的排序可以继续查看。</span> : <span>尚无足够的独立图片比较可验证。训练完成也不代表已经懂得你的审美。</span>}</div>
        <details className="lab-detail"><summary>模型与训练详情</summary><dl><dt>视觉编码</dt><dd>FashionSigLIP · q8</dd><dt>偏好网络</dt><dd>768 → 16 tanh → 1</dd><dt>训练方式</dt><dd>成对排序 · Adam</dd><dt>运行位置</dt><dd>{isDesktop() ? "此电脑 · 离线运行" : "当前浏览器"}</dd><dt>训练轮数</dt><dd>{active?.result.metrics.epochs ?? "尚未训练"}</dd><dt>训练损失</dt><dd>{active?.result.metrics.finalLoss?.toFixed(4) ?? "—"}</dd><dt>训练选择拟合</dt><dd>{active?.result.metrics.trainingAccuracy != null ? `${Math.round(active.result.metrics.trainingAccuracy * 100)}%` : "—"}</dd></dl><p>拟合度仅描述已见过的选择。验证会另训模型，按图片隔离训练集和验证集，再与线性模型比较。未点击、跳过与“两套都不喜欢”不作为左右排序标签。</p><p><a href="https://huggingface.co/Marqo/marqo-fashionSigLIP" target="_blank" rel="noreferrer">视觉模型来源 ↗</a> · 固定版本 {VISUAL_MODEL_INFO.revision.slice(0, 8)}</p></details>
        <div className="lab-secondary"><button onClick={exportLearning} disabled={busy}><ArrowDownToLine size={13}/>导出学习档案</button><button onClick={() => setReset(!reset)} disabled={busy}><RotateCcw size={12}/>清空学习</button></div>
        {reset && <div className="lab-reset">将移除两类选择、自选参考图和训练结果，衣橱与原有参考坐标会保留。<div><button disabled={busy} onClick={() => setReset(false)}>保留</button><button disabled={busy} onClick={clearLearning}>确认清空</button></div></div>}
      </aside></div>

      <section className="lab-panel lab-wide"><div className="lab-panel-head"><div><span className="lab-kicker">LEARNED FROM YOUR CHOICES</span><h2>模型眼中的风格线索</h2></div><span className="reference-count">{label(channel)} · {model ? "本次训练结果" : "等待更新模型"}</span></div>
        {model ? <div className="lab-result-grid"><div><p>按模型的相对偏好分数排序；排名不是匹配百分比，也不是合身程度。</p><div className="lab-rank-grid">{ranked.slice(0, 3).map((r, i) => <article key={r.id} className="lab-rank-item"><img src={r.image} alt={r.name}/><strong>0{i + 1}</strong><h3>{r.name}</h3><p>相对分数 {r.score.toFixed(2)}</p><small>{active?.result.trainedImageIds.includes(r.id) ? "已参与本次训练" : "未参与本次训练"}</small></article>)}</div></div><div><h3>学习空间</h3><svg className="lab-map" viewBox="0 0 360 280" role="img" aria-label="MLP隐藏层的二维投影，轴没有预设的风格含义"><path d="M30 140H330M180 25V250" stroke="#d8e0cf" strokeDasharray="4 5"/>{map.map((point, i) => { const x = 180 + point[0] * mapScale, y = 140 - point[1] * mapScale; return <g key={references[i].id}><circle className={`map-point ${ranked[0]?.id === references[i].id ? "top" : ""}`} cx={x} cy={y} r={ranked[0]?.id === references[i].id ? 10 : 7}><title>{references[i].name}</title></circle><text x={x} y={y + 22} textAnchor="middle">{i + 1}</text></g>; })}<text x="315" y="266" textAnchor="end">投影维度一</text><text x="19" y="21">维度二</text></svg><p className="lab-map-caption">将 MLP 隐藏层做二维 PCA 投影。点号对应下方参考图；平面距离只保留部分表示差异，两个轴不等于“简洁”或“鲜明”。</p></div></div> : <div className="lab-empty"><BrainCircuit size={31}/><h3>{learned[channel] ? "新选择，等待模型消化" : "你的选择，会改变这里的排序"}</h3><p>完成比较并更新模型后，这里展示真实网络输出与学习空间。</p></div>}
      </section>

      <section className="lab-panel lab-wide"><div className="lab-library-head"><div><span className="lab-kicker">MAKE THE REFERENCE LIBRARY YOURS</span><h2>把真实的喜欢，带进来</h2><p>初始 8 张为 AI 参考图。加入更多不同场景的穿搭，让学习材料更接近你的生活。</p></div></div>
        <div className="lab-upload-note"><p>自选图片在此设备提取特征并保存。{isDesktop() ? "软件已内置视觉模型，无需联网下载；图片和选择只留在本机。" : "首次分析需下载约 94 MB 模型及运行组件；参考图和选择不会因此上传。"}最多添加 {MAX_CUSTOM} 张。</p><label className={`lab-upload-button ${busy || custom.length >= MAX_CUSTOM ? "busy" : ""}`} onPointerEnter={warmEncoderOnIntent} onFocus={warmEncoderOnIntent}><ImagePlus size={16}/>添加我的参考图<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || custom.length >= MAX_CUSTOM} aria-label="添加我的穿搭参考图" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; void addReference(file); }}/></label></div>
        {(encoding || prewarming) && <div className="lab-evaluation" role="status"><b>{encoderProgress?.message}</b>{encoderProgress?.progress != null && <progress className="lab-progress" value={encoderProgress.progress} max={100}/>}<button className="subtle-button" onClick={cancelAnalysis}><X size={12}/>{encoding ? "取消分析" : "取消准备"}</button></div>}
        <div className="lab-gallery">{references.map((r, i) => <div key={r.id}><img src={r.image} alt={r.name} loading="lazy"/><span title={r.name}>{String(i + 1).padStart(2, "0")} · {r.name}</span>{r.custom && <button disabled={busy} onClick={() => removeReference(r.id)} aria-label={`移除参考图${r.name}`}><Trash2 size={12}/></button>}</div>)}</div>
        <p className="lab-footer-note">{isDesktop() ? "选择与自选图片保存在此电脑的软件数据目录，和网页版分开。" : "选择与自选图片保存在当前浏览器，清除浏览器数据会移除它们。"}导出包含特征、选择与训练权重，不包含图片。原有“参考坐标”仍基于人工标注，用来解释风格，未混作神经网络输出。</p>
      </section>
    </>}
  </>;
}
