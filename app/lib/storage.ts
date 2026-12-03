export type Garment = { id: string; name: string; category: string; color: string; createdAt: string };
export type GarmentPreview = Garment & { thumbnail?: Blob | null };
type StoredGarment = Garment & { image: Blob | string };
export type GarmentPage = { items: GarmentPreview[]; total: number; matching: number; index: number };

const DB_NAME = "yixu-wardrobe-v1";
const GARMENTS = "garments";
const PREVIEWS = "garment-previews";
const DATE_INDEX = "by-date";
const CATEGORY_INDEX = "by-category-and-date";
export const WARDROBE_PAGE_SIZE = 12;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      const garments = oldVersion === 0
        ? db.createObjectStore(GARMENTS, { keyPath: "id" })
        : request.transaction!.objectStore(GARMENTS);
      garments.createIndex(DATE_INDEX, "createdAt");
      garments.createIndex(CATEGORY_INDEX, ["category", "createdAt"]);
      db.createObjectStore(PREVIEWS, { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error("衣橱数据库暂时不可用，请关闭其他衣序窗口后重试。"));
    };
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("衣橱数据库操作未完成。"));
  });
}

async function readGarment(db: IDBDatabase, id: string): Promise<StoredGarment | undefined> {
  const tx = db.transaction(GARMENTS, "readonly");
  const request = tx.objectStore(GARMENTS).get(id);
  await finished(tx);
  return request.result;
}

function describe({ id, name, category, color, createdAt }: Garment): Garment {
  return { id, name, category, color, createdAt };
}

async function originalBlob(image: StoredGarment["image"]): Promise<Blob> {
  if (image instanceof Blob) return image;
  if (typeof image !== "string" || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(image)) {
    throw new Error("这张衣物图片暂时无法读取。");
  }
  const response = await fetch(image);
  if (!response.ok) throw new Error("这张衣物图片暂时无法读取。");
  return response.blob();
}

async function makeThumbnail(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建衣物缩略图。");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(photo => photo ? resolve(photo) : reject(new Error("无法创建衣物缩略图。")), "image/webp", .8);
    });
  } finally { bitmap.close(); }
}

async function scanPage(db: IDBDatabase, category: string | undefined, page: number) {
  const tx = db.transaction([GARMENTS, PREVIEWS], "readonly");
  const garments = tx.objectStore(GARMENTS);
  const previews = tx.objectStore(PREVIEWS);
  const index = garments.index(category ? CATEGORY_INDEX : DATE_INDEX);
  const range = category ? IDBKeyRange.bound([category], [category, []]) : undefined;
  const total = garments.count();
  const matching = category ? index.count(range) : total;
  const entries: { id: string; preview?: GarmentPreview }[] = [];
  let pageIndex = 0;
  matching.onsuccess = () => {
    pageIndex = Math.max(0, Math.min(page, Math.ceil(matching.result / WARDROBE_PAGE_SIZE) - 1));
    let skip = pageIndex * WARDROBE_PAGE_SIZE;
    const cursor = index.openKeyCursor(range, "prev");
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (skip) { row.advance(skip); skip = 0; return; }
      const entry: typeof entries[number] = { id: String(row.primaryKey) };
      entries.push(entry);
      const preview = previews.get(row.primaryKey);
      preview.onsuccess = () => { entry.preview = preview.result; };
      if (entries.length < WARDROBE_PAGE_SIZE) row.continue();
    };
  };
  await finished(tx);
  return { entries, total: total.result, matching: matching.result, index: pageIndex };
}

async function cachePreviews(db: IDBDatabase, missing: GarmentPreview[]) {
  const tx = db.transaction([GARMENTS, PREVIEWS], "readwrite");
  const garments = tx.objectStore(GARMENTS);
  const previews = tx.objectStore(PREVIEWS);
  for (const item of missing) {
    const exists = garments.getKey(item.id);
    exists.onsuccess = () => {
      if (exists.result === undefined) return;
      const current = previews.get(item.id);
      current.onsuccess = () => {
        if (!current.result || (item.thumbnail !== undefined && current.result.thumbnail === undefined) ||
          (item.thumbnail && !current.result.thumbnail)) previews.put(item);
      };
    };
  }
  await finished(tx);
}

export async function getGarmentPage({
  category, index = 0, thumbnails = true, signal,
}: { category?: string; index?: number; thumbnails?: boolean; signal?: AbortSignal } = {}): Promise<GarmentPage> {
  signal?.throwIfAborted();
  const db = await openDatabase();
  try {
    const page = await scanPage(db, category, index);
    const items: GarmentPreview[] = [];
    const missing: GarmentPreview[] = [];
    for (const { id, preview } of page.entries) {
      signal?.throwIfAborted();
      if (preview && (!thumbnails || preview.thumbnail !== undefined)) {
        items.push(thumbnails ? preview : describe(preview));
        continue;
      }
      // Old rows have no cached preview. Decode at most one original at a time.
      const record = await readGarment(db, id);
      if (!record) continue;
      const item: GarmentPreview = describe(record);
      if (thumbnails) item.thumbnail = await originalBlob(record.image).then(makeThumbnail).catch(() => null);
      items.push(item);
      missing.push(item);
    }
    signal?.throwIfAborted();
    if (missing.length) await cachePreviews(db, missing).catch(() => undefined);
    return { items, total: page.total, matching: page.matching, index: page.index };
  } finally { db.close(); }
}

export async function getGarmentImage(id: string): Promise<Blob> {
  const db = await openDatabase();
  try {
    const item = await readGarment(db, id);
    if (!item) throw new Error("这件衣物已从衣橱移除。");
    return await originalBlob(item.image);
  } finally { db.close(); }
}

export async function saveGarment(item: Garment, image: Blob): Promise<void> {
  const thumbnail = await makeThumbnail(image);
  const db = await openDatabase();
  try {
    const tx = db.transaction([GARMENTS, PREVIEWS], "readwrite");
    tx.objectStore(GARMENTS).put({ ...item, image });
    tx.objectStore(PREVIEWS).put({ ...item, thumbnail });
    await finished(tx);
  } finally { db.close(); }
}

export async function deleteGarment(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([GARMENTS, PREVIEWS], "readwrite");
    tx.objectStore(GARMENTS).delete(id);
    tx.objectStore(PREVIEWS).delete(id);
    await finished(tx);
  } finally { db.close(); }
}
