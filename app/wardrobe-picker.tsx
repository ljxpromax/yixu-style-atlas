"use client";

import { useEffect, useState } from "react";
import { getGarmentPage, WARDROBE_PAGE_SIZE, type Garment, type GarmentPage } from "./lib/storage";
import { Modal } from "./modal";

export function useWardrobePage(category: string | undefined, index: number, revision: number, thumbnails: boolean) {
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

export function WardrobePagination({ page, onPage }: { page: GarmentPage; onPage: (index: number) => void }) {
  const pages = Math.ceil(page.matching / WARDROBE_PAGE_SIZE);
  if (pages <= 1) return null;
  return <nav className="wardrobe-pagination" aria-label="衣橱分页">
    <button className="subtle-button" disabled={page.index === 0} onClick={() => onPage(page.index - 1)}>上一页</button>
    <span>第 {page.index + 1} / {pages} 页</span>
    <button className="subtle-button" disabled={page.index + 1 >= pages} onClick={() => onPage(page.index + 1)}>下一页</button>
  </nav>;
}

export function WardrobePicker({ revision = 0, purpose = "try-on", onClose, onPick }: {
  revision?: number; purpose?: "try-on" | "learning"; onClose: () => void; onPick: (item: Garment) => void | Promise<void>;
}) {
  const [index, setIndex] = useState(0);
  const outcome = useWardrobePage(undefined, index, revision, false);
  const data = outcome?.data;
  const learning = purpose === "learning";
  return <Modal title={learning ? "从衣橱选择参考图" : "从衣橱选择衣物"} onClose={onClose}>
    <div className="wardrobe-picker">
      {!outcome && <p role="status">正在读取衣橱…</p>}
      {outcome?.error && <p role="alert">衣橱暂时无法读取。</p>}
      {data?.total === 0 && <p role="status">衣橱还没有衣物。</p>}
      {data && data.total > 0 && <>
        <select aria-label={learning ? "选择要添加的衣物" : "选择要试穿的衣物"} value="" onChange={event => {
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
