"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDownToLine, ArrowRight, ArrowUpRight, BrainCircuit, Check, ChevronRight, Compass, Heart, ImagePlus, Info, Layers3, LoaderCircle, Plus, RotateCcw, ScanLine, Shirt, SlidersHorizontal, Sparkles, Trash2, Upload, X } from "lucide-react";
import { AXES, LOOKS, closestLook, deriveProfile, describeVector, restoreStyleState, type Look, type PreferenceSignal, type SignalType, type StyleVector } from "./lib/style-model";
import { deleteGarment, getGarmentImage, getGarmentPage, saveGarment, WARDROBE_PAGE_SIZE, type Garment, type GarmentPage } from "./lib/storage";

import { isDesktop } from "./lib/desktop-environment";
import PreferenceLab from "./preference-lab";

type Page = "learn" | "explore" | "coordinates" | "wardrobe" | "tryon";
type ServiceStatus = { configured: boolean; providerLabel: string; maxFileBytes?: number; };
const NAV = [
  { id: "learn" as const, label: "审美学习", en: "LEARN MY STYLE", icon: BrainCircuit },
  { id: "explore" as const, label: "参考图册", en: "DISCOVER", icon: Compass },
  { id: "coordinates" as const, label: "参考坐标", en: "MY ATLAS", icon: SlidersHorizontal },
  { id: "wardrobe" as const, label: "我的衣橱", en: "WARDROBE", icon: Shirt },
  { id: "tryon" as const, label: "AI 换装", en: "TRY IT ON", icon: ScanLine },
];
const FILTERS = ["全部风格", "简约日常", "自然松弛", "鲜明表达"];
const KEY = "yixu-style-profile-v1";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const GARMENT_CATEGORIES = ["上装", "下装", "外套", "连衣裙", "鞋履", "配饰"];

function Mark({ small = false }: { small?: boolean }) {
  return <svg width={small ? 27 : 38} height={small ? 27 : 38} viewBox="0 0 44 44" fill="none" aria-hidden="true"><path d="M22 3C16 12 13 15 3 22c10 6 13 10 19 19 6-9 10-13 19-19C32 15 28 12 22 3Z" stroke="currentColor" strokeWidth="1.3"/><path d="M22 8v28M8 22h28M12 12l20 20M12 32l20-20" stroke="currentColor" strokeWidth=".65"/><circle cx="22" cy="22" r="6" fill="currentColor"/></svg>;
}

function LookImage({ look, className = "", children }: { look: Look; className?: string; children?: ReactNode }) {
  return (
    <div className={`look-image ${className}`} role="img" aria-label={`${look.name}，${look.tags.join("、")}穿搭参考`}>
      <img className="look-photo" src={`/images/looks/${look.id}.webp`} alt="" loading="lazy" decoding="async"/>
      {children}
    </div>
  );
}

function Radar({ vector, large = false }: { vector: StyleVector | null; large?: boolean }) {
  const center = 140, r = 88;
  const points = (s: number) => `${center},${center-r*s} ${center+r*s},${center} ${center},${center+r*s} ${center-r*s},${center}`;
  const data = vector ? `${center},${center-r*vector.decoration/100} ${center+r*vector.contrast/100},${center} ${center},${center+r*vector.structure/100} ${center-r*vector.ease/100},${center}` : null;
  return <svg className={`radar ${large ? "radar-large" : ""}`} viewBox="0 0 280 280" role="img" aria-label={vector ? `审美坐标：装饰${vector.decoration}，鲜明${vector.contrast}，利落${vector.structure}，宽松${vector.ease}` : "尚未选择参考图，审美坐标为空"}>
    {[.25,.5,.75,1].map(n => <polygon key={n} points={points(n)} fill="none" stroke="#d7ddd4" strokeDasharray={n === 1 ? undefined : "2 4"}/>)}<path d="M140 52v176M52 140h176" stroke="#dde2da"/>
    {data && <><polygon points={data} fill="#53715b" fillOpacity=".18" stroke="#45644d" strokeWidth="1.8"/>{data.split(" ").map((point,i) => <circle key={i} cx={point.split(",")[0]} cy={point.split(",")[1]} r="3.5" fill="#45644d"/>)}</>}
    {!vector && <><circle cx="140" cy="140" r="3" fill="#acb5a7"/><text x="140" y="164" textAnchor="middle" className="radar-empty">等待你的第一票</text></>}
    <text x="140" y="31" textAnchor="middle">装饰</text><text x="253" y="144" textAnchor="middle">鲜明</text><text x="140" y="254" textAnchor="middle">利落</text><text x="27" y="144" textAnchor="middle">宽松</text>
  </svg>;
}

function Modal({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={`modal ${wide ? "modal-wide" : ""}`} onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose(); }} aria-label={title}><div className="modal-heading"><h2>{title}</h2><button className="icon-button" aria-label="关闭弹窗" onClick={onClose}><X size={20}/></button></div>{children}</dialog>;
}

async function checkImageFile(file: File): Promise<void> {
  if (!["image/jpeg","image/png","image/webp"].includes(file.type)) throw new Error("请选择 JPG、PNG 或 WebP 图片。");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("图片需要小于 5 MB，请选择较小的图片。");
  if (!file.size) throw new Error("这张图片为空，请重新选择。");
  const imageUrl=URL.createObjectURL(file);try{await new Promise<void>((resolve,reject)=>{const img=new Image();img.onload=()=>{if(img.naturalWidth<32||img.naturalHeight<32||img.naturalWidth*img.naturalHeight>30000000)reject(new Error("请选择尺寸合适的图片（至少32像素，最多3000万像素）。"));else resolve();};img.onerror=()=>reject(new Error("图片无法解码，请重新选择有效的照片。"));img.src=imageUrl;});}finally{URL.revokeObjectURL(imageUrl);}
}

export default function Home() {
  const [page,setPage]=useState<Page>("learn");
  const [signals,setSignals]=useState<PreferenceSignal[]>([]);
  const [overrides,setOverrides]=useState<StyleVector|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [channel,setChannel]=useState<SignalType>("wear");
  const [filter,setFilter]=useState("全部风格");
  const [detail,setDetail]=useState<Look|null>(null);
  const [about,setAbout]=useState(false),[reset,setReset]=useState(false),[upload,setUpload]=useState(false);
  const [notice,setNotice]=useState("");
  const [wardrobeFilter,setWardrobeFilter]=useState<string>();
  const [wardrobePage,setWardrobePage]=useState(0),[wardrobeRevision,setWardrobeRevision]=useState(0);
  const [wardrobePicker,setWardrobePicker]=useState(false);
  const [service,setService]=useState<ServiceStatus|null>(null),[serviceError,setServiceError]=useState("");
  const [person,setPerson]=useState<File|null>(null),[garment,setGarment]=useState<File|null>(null);
  const [consent,setConsent]=useState(false),[generating,setGenerating]=useState(false),[result,setResult]=useState(""),[tryError,setTryError]=useState("");
  const generation=useRef<AbortController|null>(null);
  const photoRequest=useRef({person:0,garment:0});
  const profile=useMemo(()=>deriveProfile(signals),[signals]);
  const summary=profile[channel],vector=channel === "wear" && overrides ? overrides : summary.vector;
  const nearest=vector ? closestLook(vector) : null;
  const uniqueChoices=new Set(signals.map(s=>s.lookId)).size;

  useEffect(()=>{
    try { const raw=JSON.parse(localStorage.getItem(KEY)||"null"); if(raw){const restored=restoreStyleState(raw);setSignals(restored.signals);setOverrides(restored.overrides);} } catch{setNotice("已有风格记录无法读取，可以重新开始探索。");}
    setLoaded(true);
    return ()=>generation.current?.abort();
  },[]);
  useEffect(()=>{if(!loaded)return;try{localStorage.setItem(KEY,JSON.stringify({signals,overrides}));}catch{setNotice(isDesktop()?"本机存储不可用，本次风格选择可能无法保留。":"浏览器存储不可用，本次风格选择可能无法保留。");}},[signals,overrides,loaded]);
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(""),4300);return()=>clearTimeout(timer);},[notice]);
  useEffect(()=>{
    if(page!=="tryon")return;const controller=new AbortController();setService(null);setServiceError("");
    fetch("/api/try-on",{signal:controller.signal,credentials:"same-origin"}).then(async r=>{const data=await r.json() as ServiceStatus;if(!r.ok)throw new Error(r.status===401?"请登录后使用换装功能。":"暂时无法获取换装服务状态。");setService(data);}).catch(e=>{if(e.name!=="AbortError")setServiceError(e.message);});
    return()=>controller.abort();
  },[page]);

  function navigate(next:Page){
    if (next !== page) {
      photoRequest.current.person++;
      photoRequest.current.garment++;
      setWardrobePicker(false);
    }
    setPage(next);
    window.scrollTo({top:0,behavior:"smooth"});
  }
  function toggle(lookId:string,type:SignalType){setSignals(current=>current.some(s=>s.lookId===lookId&&s.type===type)?current.filter(s=>!(s.lookId===lookId&&s.type===type)):[...current,{lookId,type}]);if(type==="wear")setOverrides(null);}
  function selected(id:string,type:SignalType){return signals.some(s=>s.lookId===id&&s.type===type);}
  function exportProfile(){const content={product:"衣序 Style Atlas",version:1,exportedAt:new Date().toISOString(),signals,personalAdjustments:overrides,profile,method:"人工参考图锚点与选择均值；覆盖率表示参考图覆盖，不表示审美准确率。",imageStorage:isDesktop()?"衣橱图片保存在此电脑的软件数据目录，此档案不包含图片。":"衣橱图片保存在当前浏览器，此档案不包含图片。"};const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:"application/json"}));const anchor=document.createElement("a");anchor.href=url;anchor.download=`衣序-风格档案-${new Date().toISOString().slice(0,10)}.json`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice("风格档案已导出，衣橱图片仍保存在此设备。");}
  async function chooseTryImage(file:File|undefined,type:"person"|"garment"){
    if (!file) return;
    const request = ++photoRequest.current[type];
    try {
      await checkImageFile(file);
      if (request !== photoRequest.current[type]) return;
      if (type === "person") setPerson(file);
      else setGarment(file);
      setResult(""); setTryError(""); setConsent(false);
    } catch (error) {
      if (request === photoRequest.current[type]) setNotice((error as Error).message);
    }
  }
  async function useGarment(item:Garment){
    const request = ++photoRequest.current.garment;
    try {
      const photo = await getGarmentImage(item.id);
      if (request !== photoRequest.current.garment) return;
      setGarment(new File([photo], `${item.name}.${photo.type.split("/")[1] || "jpg"}`, { type: photo.type }));
      setConsent(false); setResult(""); setTryError(""); setWardrobePicker(false);
      navigate("tryon");
    } catch (error) {
      if (request === photoRequest.current.garment) setNotice((error as Error).message || "这张衣物图片暂时无法读取。");
    }
  }
  async function removeGarment(id: string){
    try {
      await deleteGarment(id);
      setWardrobeRevision(revision => revision + 1);
      setNotice("已从此设备的衣橱移除。");
    } catch { setNotice("删除未完成，请重试。"); }
  }
  async function generate(){if(!person||!garment||!consent||!service?.configured||generating)return;const controller=new AbortController();generation.current=controller;setGenerating(true);setTryError("");setResult("");const form=new FormData();form.set("person",person);form.set("garment",garment);form.set("consent","true");try{const response=await fetch("/api/try-on",{method:"POST",body:form,signal:controller.signal});const data=await response.json() as {error?:string;imageDataUrl?:string};if(!response.ok)throw new Error(data.error||"这次换装没有完成，请稍后再试。");if(!data.imageDataUrl?.startsWith("data:image/"))throw new Error("换装服务没有返回有效图片。");setResult(data.imageDataUrl);}catch(e){setTryError((e as Error).name==="AbortError"?"已取消本次换装。":(e as Error).message);}finally{setGenerating(false);generation.current=null;}}
  const visibleLooks=LOOKS.filter(look=>filter==="全部风格"||(filter==="简约日常"&&[0,2].includes(look.imageIndex))||(filter==="自然松弛"&&[1,3,4,7].includes(look.imageIndex))||(filter==="鲜明表达"&&[5,6].includes(look.imageIndex)));
  function renderChannelSwitch(){return <div className="channel-switch" role="group" aria-label="偏好类型"><button className={channel==="wear"?"active":""} onClick={()=>setChannel("wear")} aria-pressed={channel==="wear"}><Shirt size={13}/>愿意穿</button><button className={channel==="inspire"?"active":""} onClick={()=>setChannel("inspire")} aria-pressed={channel==="inspire"}><Heart size={13}/>喜欢看</button></div>;}
  function renderActions(look:Look){return <div className="look-actions"><button className={selected(look.id,"inspire")?"picked":""} onClick={()=>toggle(look.id,"inspire")} aria-pressed={selected(look.id,"inspire")} aria-label={`${look.name}：喜欢看`}><Heart size={14} fill={selected(look.id,"inspire")?"currentColor":"none"}/>喜欢看</button><button className={selected(look.id,"wear")?"picked":""} onClick={()=>toggle(look.id,"wear")} aria-pressed={selected(look.id,"wear")} aria-label={`${look.name}：愿意穿`}>{selected(look.id,"wear")?<Check size={14}/>:<Shirt size={14}/>}愿意穿</button></div>;}

  return <div className="app-shell"><aside className="sidebar"><button className="brand" onClick={()=>navigate("learn")} aria-label="衣序，返回审美学习"><Mark/><span><b>衣序</b><small>STYLE ATLAS</small></span></button><p className="sidebar-caption">个人风格工作室</p><nav aria-label="主导航">{NAV.map((item,i)=><button key={item.id} className={`nav-item ${page===item.id?"active":""}`} onClick={()=>navigate(item.id)} aria-current={page===item.id?"page":undefined}><item.icon size={19}/><span>{item.label}<small>{item.en}</small></span><span className="nav-number">0{i+1}</span></button>)}</nav><div className="sidebar-bottom"><div className="side-note"><span className="tiny-star">✳</span><p>风格会生长，<br/>坐标也可以改变。</p><button onClick={()=>setAbout(true)}>关于这次探索 <ArrowUpRight size={12}/></button></div><div className="local-account"><span className="avatar">Y</span><span>我的私人空间<small>{isDesktop()?"桌面版 · 离线可用":"此设备 · 本地保存"}</small></span><button aria-label="查看数据说明" onClick={()=>setAbout(true)}><Info size={16}/></button></div></div></aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumb">个人风格工作室 <ChevronRight size={13}/><span>{NAV.find(n=>n.id===page)?.label}</span></div><div className="topbar-actions"><span className="saved-status"><span/>{loaded?"选择自动保存":"正在读取档案"}</span>{page!=="learn"&&<button className="icon-button" aria-label="导出参考风格档案" title="导出参考风格档案" onClick={exportProfile}><ArrowDownToLine size={17}/></button>}<button className="top-avatar" onClick={()=>setAbout(true)} aria-label="私人空间说明">Y</button></div></header><main>
    {page==="learn"&&<PreferenceLab/>}
    {page==="explore"&&<><section className="page-heading"><div><div className="eyebrow"><span/>CHAPTER 01 / DISCOVER YOURSELF</div><h1>穿得像自己，<br className="mobile-break"/>从喜欢开始<span>。</span></h1><p>跟随直觉选几套穿搭，让你的审美慢慢有迹可循。</p></div><button className="button button-outline" onClick={()=>navigate("coordinates")}>查看我的坐标 <ArrowUpRight size={16}/></button></section><div className="explore-layout"><section className="lookbook"><div className="section-toolbar"><div className="filter-tabs" aria-label="筛选风格">{FILTERS.map(f=><button key={f} className={filter===f?"active":""} onClick={()=>setFilter(f)} aria-pressed={filter===f}>{f}</button>)}</div><span className="reference-count">{visibleLooks.length} 组参考</span></div><div className="look-grid">{visibleLooks.map(look=><article className="look-card" key={look.id}><button className="look-open" onClick={()=>setDetail(look)} aria-label={`查看${look.name}穿搭细节`}><LookImage look={look}><span className="image-index">{String(look.imageIndex+1).padStart(2,"0")}</span><span className="image-tag">{look.tags[0]}</span><span className="image-expand"><ArrowUpRight size={17}/></span></LookImage></button><div className="look-body"><h2>{look.name}</h2><p>{look.tags.join(" · ")}</p>{renderActions(look)}</div></article>)}</div><p className="image-footnote">参考图由 AI 生成 · 先感受配色和轮廓，无需给自己一个固定标签。</p></section><aside className="profile-rail"><div className="profile-card"><div className="card-heading"><div><span className="eyebrow">MY STYLE MAP</span><h2>你的风格，正在显影</h2></div><span className="status-dot"/></div>{renderChannelSwitch()}<Radar vector={vector}/><div className="profile-insight">{nearest?<><span className="mini-label">当前更靠近</span><h3>{nearest.name}</h3><p>{summary.count} 组{channel==="wear"?"愿意穿":"喜欢看"}的参考，为你提供了一些线索。</p></>:<><h3>从一个“喜欢”开始</h3><p>欣赏的风格，和愿意穿的风格，<br/>都值得被认真记录。</p></>}</div><div className="progress-caption"><span>已探索参考</span><b>{uniqueChoices} <em>/ 8</em></b></div><div className="progress-track"><i style={{width:`${profile.coverage}%`}}/></div><button className="text-link" onClick={()=>navigate("coordinates")}>走近我的审美坐标 <ArrowRight size={15}/></button></div><div className="small-note"><span>01</span><div><h3>喜欢看，也可以不想穿</h3><p>用两个选择保留这种差别。<br/>你可以随时改主意。</p></div></div><button className="rail-footer" onClick={()=>setAbout(true)}><Info size={14}/>这些坐标是怎么来的？</button></aside></div></>}

    {page==="coordinates"&&<><section className="page-heading"><div><div className="eyebrow"><span/>CHAPTER 02 / YOUR AESTHETIC ATLAS</div><h1>你的审美，有迹可循<span>。</span></h1><p>把直觉变成能理解、能调整的视觉语言。</p></div><button className="button button-outline" onClick={exportProfile}><ArrowDownToLine size={15}/>导出风格档案</button></section><div className="coordinates-layout"><section className="coordinate-card"><div className="card-heading"><div><span className="eyebrow">PERSONAL COORDINATES</span><h2>{channel==="wear"?"我愿意穿的":"我喜欢看的"}风格</h2></div>{renderChannelSwitch()}</div><div className="coordinate-body"><div className="coordinate-chart"><Radar vector={vector} large/><span className="chart-caption">{overrides&&channel==="wear"?"已加入你的手动调整":summary.count?`依据 ${summary.count} 组参考选择`:"选择参考图后，这里会出现你的坐标"}</span></div><div className="axis-controls">{AXES.map(axis=><div className="axis-row" key={axis.key}><div className="axis-label"><b>{axis.label}</b><span>{vector?vector[axis.key]:"—"}</span></div><div className="axis-extremes"><span>{axis.left}</span><span>{axis.right}</span></div><input aria-label={`调整${axis.label}`} type="range" min="0" max="100" value={vector?.[axis.key]??50} disabled={!vector||channel==="inspire"} onChange={e=>setOverrides({...vector!,[axis.key]:Number(e.target.value)})}/></div>)}<div className="axis-control-footer"><span>{channel==="inspire"?"喜欢看的坐标随参考选择更新":"拖动滑块，让坐标更接近你的感受"}</span>{overrides&&channel==="wear"&&<button onClick={()=>setOverrides(null)}><RotateCcw size={12}/>还原选择结果</button>}</div></div></div><div className="method-note"><Info size={15}/><p>这些坐标来自参考图的人工标注与选择均值，用于表达偏好；它们不代表审美高低，也没有分析你的身体或外貌。</p></div></section><aside className="coordinate-summary"><span className="eyebrow">A NOTE TO YOURSELF</span><h2>{nearest?`一点${nearest.tags[0]}，\n很像你的选择。`:"风格的线索，\n藏在每次选择里。"}</h2>{nearest?<><div className="palette-large">{nearest.palette.map(c=><span key={c} style={{background:c}}/>)}</div><p>{nearest.subtitle}</p><div className="insight-list">{describeVector(vector).map(r=><p key={r}><span/>{r}</p>)}</div></>:<p>先去探索几组穿搭。你的选择，会让这份档案逐渐变得具体。</p>}<button className="button button-dark" onClick={()=>navigate("explore")}>{summary.count?"继续探索":"开始风格探索"}<ArrowRight size={15}/></button></aside></div><section className="selected-section"><div className="section-heading"><div><h2>收进你的风格线索</h2><p>{profile.coverageLabel}。覆盖率只表示探索过多少参考图。</p></div><button className="subtle-button" disabled={!signals.length} onClick={()=>setReset(true)}><RotateCcw size={13}/>重新探索</button></div>{signals.filter(s=>s.type===channel).length?<div className="selected-grid">{LOOKS.filter(l=>selected(l.id,channel)).map(look=><button key={look.id} onClick={()=>setDetail(look)}><LookImage look={look}/><span>{look.name}<ArrowUpRight size={13}/></span></button>)}</div>:<div className="inline-empty"><Compass size={25}/><p>还没有这类选择。去探索页标记“{channel==="wear"?"愿意穿":"喜欢看"}”。</p><button className="text-link" onClick={()=>navigate("explore")}>去探索 <ArrowRight size={14}/></button></div>}</section></>}

    {page==="wardrobe"&&<Wardrobe
      category={wardrobeFilter} index={wardrobePage} revision={wardrobeRevision}
      onFilter={category=>{setWardrobeFilter(category);setWardrobePage(0);}} onPage={setWardrobePage}
      onUpload={()=>setUpload(true)} onDelete={removeGarment} onPick={useGarment}
    />}

    {page==="tryon"&&<><section className="page-heading"><div><div className="eyebrow"><span/>CHAPTER 04 / SEE THE POSSIBILITY</div><h1>让风格，穿在自己身上<span>。</span></h1><p>用自己的照片和一件衣服，验证一种新的视觉可能。</p></div><span className={`service-badge ${service?.configured?"connected":""}`}><span/>{service?.configured?`已配置 ${service.providerLabel}`:"换装服务待连接"}</span></section><div className="tryon-layout"><section className="tryon-inputs"><div className="tryon-step"><div className="step-heading"><span>01</span><div><h2>选一张自己的照片</h2><p>光线自然、人物完整的正面照更合适</p></div></div><label className={`photo-upload ${person?"has-photo":""}`}>{person?<BlobPhoto photo={person} alt="选择的人像，仅在生成时发送"/>:<><div className="upload-symbol"><Plus size={25}/></div><b>添加人像照片</b><span>JPG / PNG / WebP，最大 5 MB</span></>}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="添加人像照片" disabled={generating} onChange={e=>{void chooseTryImage(e.target.files?.[0],"person");e.target.value="";}}/>{person&&<span className="replace-photo">点击更换照片</span>}</label></div><div className="tryon-step"><div className="step-heading"><span>02</span><div><h2>选一件想尝试的衣服</h2><p>背景干净、轮廓清晰的单品图更合适</p></div></div><label className={`photo-upload garment-upload ${garment?"has-photo":""}`}>{garment?<BlobPhoto photo={garment} alt="待试穿的衣物"/>:<><Shirt size={35} strokeWidth={1}/><b>添加衣物照片</b><span>也可以从我的衣橱中选择</span></>}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="添加试穿衣物照片" disabled={generating} onChange={e=>{void chooseTryImage(e.target.files?.[0],"garment");e.target.value="";}}/>{garment&&<span className="replace-photo">点击更换衣物</span>}</label><button className="button button-outline" disabled={generating} onClick={()=>setWardrobePicker(true)}>从衣橱选择衣物</button></div><label className="consent"><input type="checkbox" checked={consent} disabled={!service?.configured||generating} onChange={e=>setConsent(e.target.checked)}/><span>我有权使用这些图片，并同意生成时将图片发送至{service?.configured?service.providerLabel:"所连接的换装服务"}处理。</span></label><button className="button button-dark generate-button" disabled={!service?.configured||!person||!garment||!consent||generating} onClick={generate}>{generating?<LoaderCircle size={17} className="spinning"/>:<Sparkles size={17}/>} {generating?"正在生成，请稍候":service?.configured?"生成换装预览":"换装服务待连接"}</button>{generating&&<button className="subtle-button cancel-button" onClick={()=>generation.current?.abort()}>取消等待</button>}{(tryError||serviceError)&&<p className="error-message" role="alert">{tryError||serviceError}</p>}</section><section className="tryon-result"><div className="card-heading"><span className="eyebrow">YOUR NEXT POSSIBILITY</span><span>视觉预览</span></div>{result?<><img className="generated-result" src={result} alt="AI 生成的换装效果预览"/><a className="button button-outline" href={result} download={`衣序-换装预览.${result.startsWith("data:image/jpeg") ? "jpg" : result.startsWith("data:image/webp") ? "webp" : "png"}`}><ArrowDownToLine size={15}/>保存预览图片</a></>:<div className="result-empty"><div className="result-art"><svg viewBox="0 0 140 180" fill="none" aria-hidden="true"><path d="M52 22c0-20 36-20 36 0 0 11-8 18-18 18S52 33 52 22Zm0 23-25 13-12 47 19 5 13-30-6 86h58l-6-86 13 30 19-5-12-47-25-13c-9 8-27 8-36 0Z" stroke="currentColor" strokeWidth="1.1"/><path d="m70 52 0 108M47 95h46M58 114h24" stroke="currentColor" strokeWidth=".7" strokeDasharray="3 4"/></svg><span>✳</span></div><h2>{generating?"正在描绘新的可能":"下一种风格，等你试一试"}</h2><p>{generating?"图片处理中，你可以在这里等待结果。":service?.configured?"添加两张照片，生成你的换装预览。":"服务连接后，就能在这里生成换装预览。"}</p><span className="result-line"/></div>}<p className="result-note">换装用于感受配色与轮廓，不代表真实尺码或合身程度。{!result&&"未点击生成前，所选照片只留在当前页面。"}</p></section></div></>}

    <footer className="page-footer"><span>衣序 <i>/</i> STYLE IS A WAY OF KNOWING YOURSELF.</span><button onClick={()=>setAbout(true)}>关于你的数据 <ArrowUpRight size={12}/></button></footer></main></div>
    {page==="explore"&&uniqueChoices>0&&<button className="mobile-profile-link" onClick={()=>navigate("coordinates")}><span>已有 {uniqueChoices} 组风格线索</span>查看我的坐标 <ArrowRight size={15}/></button>}
    {notice&&<div className="toast" role="status"><Check size={15}/>{notice}<button aria-label="关闭提示" onClick={()=>setNotice("")}><X size={13}/></button></div>}
    {detail&&<Modal title={detail.name} wide onClose={()=>setDetail(null)}><div className="detail-layout"><LookImage look={detail}/><div className="detail-content"><span className="eyebrow">STYLE REFERENCE / {String(detail.imageIndex+1).padStart(2,"0")}</span><h3>{detail.name}</h3><p>{detail.subtitle}</p><div className="detail-tags">{detail.tags.map(t=><span key={t}>{t}</span>)}</div><div className="palette-large">{detail.palette.map(c=><span key={c} style={{background:c}} title={c}/>)}</div><div className="reference-axes">{AXES.map(a=><div key={a.key}><span>{a.left}</span><div><i style={{left:`${detail.vector[a.key]}%`}}/></div><span>{a.right}</span></div>)}</div>{renderActions(detail)}<small>AI 生成参考图 · 坐标为人工标注，仅用于探索。</small></div></div></Modal>}
    {upload&&<GarmentUpload onClose={()=>setUpload(false)} onSaved={()=>{setWardrobePage(0);setWardrobeRevision(revision=>revision+1);setUpload(false);setNotice("衣物已保存在此设备的衣橱中。");}}/>}
    {wardrobePicker&&<WardrobePicker revision={wardrobeRevision} onClose={()=>{photoRequest.current.garment++;setWardrobePicker(false);}} onPick={useGarment}/>}
    {about&&<Modal title="一份会生长的风格档案" onClose={()=>setAbout(false)}><div className="about-content"><Mark/><p>衣序从你的选择出发，把喜欢的配色、轮廓与视觉表达，整理成可理解的坐标。</p><h3>坐标如何产生？</h3><p>参考图有人工标注的四维坐标；分别对“喜欢看”和“愿意穿”的选择取均值。“愿意穿”的坐标也可以手动调整。“审美学习”页另用 FashionSigLIP 提取图片特征，并训练 MLP 学习两类偏好的相对排序。参考坐标没有作为 MLP 的训练目标；两者独立展示。</p><h3>你的数据在哪里？</h3><p>{isDesktop()?"偏好、衣橱图片、审美学习的选择、自选参考图与视觉特征，都保存在此电脑的软件数据目录，和网页版分开。视觉模型已内置，图片分析和 MLP 训练都在本机完成，无需联网。数据不会自动同步到其他设备；删除软件数据目录会移除记录。可从“衣序 → 打开数据文件夹”查看保存位置，导出的档案不包含图片。":<>偏好保存在此浏览器的本地存储，衣橱图片保存在此浏览器的 IndexedDB。审美学习的选择、自选参考图与视觉特征也保存在此浏览器的 IndexedDB，MLP 在本地训练。分析自选图片时会下载模型文件，图片不会因此上传。它们不会自动同步到其他设备。清除浏览器数据会移除记录，可以先导出风格档案。</>}</p><h3>换装会发送什么？</h3><p>{isDesktop()?"此桌面版尚未连接换装模型，所选人像和衣物照片只在当前页面预览，不会发送。":"只有服务已配置、你勾选同意并点击生成后，所选人像和衣物图才会发送至该服务。换装图片用于视觉预览。"}</p><div className="about-bottom"><span>风格没有标准答案，<br/>也可以随你一起改变。</span><button className="button button-dark" onClick={()=>setAbout(false)}>继续探索 <ArrowRight size={15}/></button></div></div></Modal>}
    {reset&&<Modal title="重新开始风格探索？" onClose={()=>setReset(false)}><p className="reset-copy">这会清除“喜欢看”“愿意穿”和手动坐标。我的衣橱中的衣物会保留。</p><div className="modal-actions"><button className="button button-outline" onClick={()=>setReset(false)}>保留记录</button><button className="button button-dark" onClick={()=>{setSignals([]);setOverrides(null);setReset(false);setNotice("风格选择已清空，可以开始新的探索。");}}>重新开始</button></div></Modal>}
  </div>;
}

function BlobPhoto({ photo, alt, lazy = false }: { photo: Blob; alt: string; lazy?: boolean }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const node = image.current;
    if (!node) return;
    const url = URL.createObjectURL(photo);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  return <img ref={image} alt={alt} loading={lazy ? "lazy" : undefined} decoding="async"/>;
}

function useWardrobePage(category: string | undefined, index: number, revision: number, thumbnails: boolean) {
  const key = JSON.stringify([category, index, revision, thumbnails]);
  const [outcome, setOutcome] = useState<{ key: string; data?: GarmentPage; error?: true }>();
  useEffect(() => {
    const controller = new AbortController();
    void getGarmentPage({ category, index, thumbnails, signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setOutcome({ key, data });
    }, () => {
      if (!controller.signal.aborted) setOutcome({ key, error: true });
    });
    return () => controller.abort();
  }, [category, index, thumbnails, key]);
  return outcome?.key === key ? outcome : undefined;
}

function WardrobePagination({ page, onPage }: { page: GarmentPage; onPage: (index: number) => void }) {
  const pages = Math.ceil(page.matching / WARDROBE_PAGE_SIZE);
  if (pages <= 1) return null;
  return <nav className="wardrobe-pagination" aria-label="衣橱分页">
    <button className="subtle-button" disabled={page.index === 0} onClick={() => onPage(page.index - 1)}>上一页</button>
    <span>第 {page.index + 1} / {pages} 页</span>
    <button className="subtle-button" disabled={page.index + 1 >= pages} onClick={() => onPage(page.index + 1)}>下一页</button>
  </nav>;
}

function Wardrobe({ category, index, revision, onFilter, onPage, onUpload, onDelete, onPick }: {
  category?: string; index: number; revision: number;
  onFilter: (category?: string) => void; onPage: (index: number) => void; onUpload: () => void;
  onDelete: (id: string) => Promise<void>; onPick: (item: Garment) => Promise<void>;
}) {
  const outcome = useWardrobePage(category, index, revision, true);
  const data = outcome?.data;
  return <>
    <section className="page-heading">
      <div><div className="eyebrow"><span/>CHAPTER 03 / YOUR EVERYDAY PIECES</div><h1>好风格，从已有的开始<span>。</span></h1><p>留下你真正拥有的单品，慢慢建立自己的视觉语言。</p></div>
      <button className="button button-dark" onClick={onUpload}><Plus size={17}/>添加衣物</button>
    </section>
    <div className="wardrobe-toolbar">
      <div className="filter-tabs" aria-label="筛选衣物">{[undefined, ...GARMENT_CATEGORIES].map(filter =>
        <button key={filter ?? "all"} className={category === filter ? "active" : ""} aria-pressed={category === filter} onClick={() => onFilter(filter)}>{filter ?? "全部单品"}</button>
      )}</div>
      {data && <span className="reference-count">{data.total} 件衣物</span>}
    </div>
    {!outcome && <p className="wardrobe-status" role="status">正在读取衣橱…</p>}
    {outcome?.error && <p className="wardrobe-status" role="alert">衣橱暂时无法读取。请关闭其他衣序窗口后重新进入衣橱。</p>}
    {data?.total === 0 && <div className="wardrobe-empty">
      <div className="empty-art"><Shirt size={78} strokeWidth={.65}/><span className="art-circle"/><span className="art-star">✳</span></div>
      <span className="eyebrow">A WARDROBE THAT FEELS LIKE YOU</span><h2>先从最常穿的那一件开始</h2>
      <p>拍一张照片，记下颜色与类别。<br/>它会成为你探索个人穿搭的第一个真实素材。</p>
      <button className="button button-dark" onClick={onUpload}><ImagePlus size={17}/>添加第一件衣物</button>
      <small>{isDesktop() ? "照片只保存在此电脑的软件数据目录，不会自动上传。" : "照片只保存在当前浏览器，不会自动上传。"}</small>
    </div>}
    {data && data.total > 0 && <>
      {!data.matching && <p className="wardrobe-status" role="status">这个类别还没有衣物。</p>}
      <div className="garment-grid">
        {data.items.map(item => <article className="garment-card" key={item.id}>
          <div className="garment-image">
            {item.thumbnail ? <BlobPhoto photo={item.thumbnail} alt={item.name} lazy/> : <Shirt className="garment-placeholder" aria-hidden="true" size={43} strokeWidth={.9}/>}
            <button aria-label={`删除${item.name}`} title={`删除${item.name}`} onClick={() => void onDelete(item.id)}><Trash2 size={15}/></button>
          </div>
          <div className="garment-info">
            <div><h2>{item.name}</h2><p>{item.category} · {item.color || "未标记颜色"}</p></div>
            <button className="icon-button" onClick={() => void onPick(item)} aria-label={`用${item.name}试穿`} title="用这件衣物试穿"><ArrowUpRight size={19}/></button>
          </div>
        </article>)}
        <button className="add-garment-card" onClick={onUpload}><Plus size={27}/><span>再添一件</span></button>
      </div>
      <WardrobePagination page={data} onPage={onPage}/>
    </>}
    <div className="wardrobe-note">
      <Layers3 size={19}/><p><b>慢慢整理，不急着买新的。</b><span>{isDesktop()
        ? "衣橱与风格档案保存在此电脑。可从“衣序 → 打开数据文件夹”查看保存位置。"
        : "衣橱与风格档案保存在此设备，清除浏览器数据会同时移除记录。"}</span></p>
    </div>
  </>;
}

function WardrobePicker({ revision, onClose, onPick }: {
  revision: number; onClose: () => void; onPick: (item: Garment) => Promise<void>;
}) {
  const [index, setIndex] = useState(0);
  const outcome = useWardrobePage(undefined, index, revision, false);
  const data = outcome?.data;
  return <Modal title="从衣橱选择衣物" onClose={onClose}>
    <div className="wardrobe-picker">
      {!outcome && <p role="status">正在读取衣橱…</p>}
      {outcome?.error && <p role="alert">衣橱暂时无法读取。</p>}
      {data?.total === 0 && <p role="status">衣橱还没有衣物。</p>}
      {data && data.total > 0 && <>
        <select aria-label="选择要试穿的衣物" value="" onChange={event => {
          const item = data.items.find(garment => garment.id === event.target.value);
          if (item) void onPick(item);
        }}>
          <option value="">请选择衣物</option>
          {data.items.map(item => <option key={item.id} value={item.id}>{item.name} · {item.category}</option>)}
        </select>
        <WardrobePagination page={data} onPage={setIndex}/>
      </>}
    </div>
  </Modal>;
}

function GarmentUpload({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [photo, setPhoto] = useState<File | null>(null), [name, setName] = useState(""), [category, setCategory] = useState(GARMENT_CATEGORIES[0]);
  const [color, setColor] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const selection = useRef(0);
  async function selectPhoto(file?: File) {
    if (!file) return;
    const request = ++selection.current;
    try {
      await checkImageFile(file);
      if (request === selection.current) { setPhoto(file); setError(""); }
    } catch (error) {
      if (request === selection.current) setError((error as Error).message);
    }
  }
  async function add() {
    if (!photo || !name.trim() || busy) return;
    setBusy(true);
    try {
      const item: Garment = { id: crypto.randomUUID(), name: name.trim().slice(0,60), category, color: color.trim().slice(0,30), createdAt: new Date().toISOString() };
      await saveGarment(item, photo);
      onSaved();
    } catch {
      setError(isDesktop() ? "未能保存，可能是本机存储空间不足。请换一张较小的图片重试。" : "未能保存，可能是浏览器存储空间不足。请换一张较小的图片重试。");
    } finally { setBusy(false); }
  }
  return <Modal title="添加一件真实的单品" onClose={onClose}>
    <form className="garment-form" onSubmit={event => { event.preventDefault(); void add(); }}>
      <label className={`photo-upload form-photo ${photo ? "has-photo" : ""}`}>
        {photo ? <BlobPhoto photo={photo} alt="即将添加的衣物"/> : <><Upload size={25}/><b>选择衣物照片</b><span>JPG / PNG / WebP，最大 5 MB</span></>}
        <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="上传衣物图片" disabled={busy} onChange={event => {
          const file = event.target.files?.[0]; event.target.value = ""; void selectPhoto(file);
        }}/>
        {photo && <span className="replace-photo">点击更换图片</span>}
      </label>
      <label>单品名称<input required maxLength={60} placeholder="例如：常穿的米白色针织衫" value={name} onChange={event => setName(event.target.value)}/></label>
      <div className="form-row">
        <label>类别<select value={category} onChange={event => setCategory(event.target.value)}>{GARMENT_CATEGORIES.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>主要颜色<input maxLength={30} placeholder="例如：米白" value={color} onChange={event => setColor(event.target.value)}/></label>
      </div>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button type="submit" className="button button-dark" disabled={!photo || !name.trim() || busy}>{busy ? <LoaderCircle size={16} className="spinning"/> : <Plus size={16}/>}保存到我的衣橱</button>
      <small>{isDesktop() ? "图片仅保存在此电脑的软件数据目录。" : "图片仅保存在当前浏览器。"}</small>
    </form>
  </Modal>;
}
