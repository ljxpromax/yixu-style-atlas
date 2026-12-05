export type StoredReference = {
  id: string;
  name: string;
  image: Blob;
  embedding: number[];
  sourceDigest?: string;
  photoDigest?: string;
};
export type LearningSnapshot = { version: 1; modelRevision: string; feedback: unknown[]; custom: StoredReference[]; rankings?: unknown };
type StoredProfile = Omit<LearningSnapshot, "custom" | "rankings"> & { referenceIds: string[] };

const DB_NAME = "yixu-learning-v1";
const PROFILE = "profile";
const REFERENCES = "references";
const CURRENT = "current";
const RANKINGS = "rankings";
let saved = Promise.resolve();

function migrateReference(value: unknown): StoredReference | null {
  if (!value || typeof value !== "object") return null;
  const { id, name, image, embedding } = value as Record<string, unknown>;
  const prefix = "data:image/jpeg;base64,";
  if (typeof id !== "string" || !/^custom-[a-f0-9-]{36}$/.test(id) || typeof name !== "string" ||
    !name.trim() || typeof image !== "string" || !image.startsWith(prefix) ||
    image.length > 6 * 1024 * 1024 || !Array.isArray(embedding)) return null;
  try {
    const bytes = Uint8Array.from(atob(image.slice(prefix.length)), char => char.charCodeAt(0));
    return { id, name, image: new Blob([bytes], { type: "image/jpeg" }), embedding };
  } catch {
    return null;
  }
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    let blocked = false;
    request.onupgradeneeded = event => {
      const references = request.result.createObjectStore(REFERENCES, { keyPath: "id" });
      if (event.oldVersion === 0) { request.result.createObjectStore(PROFILE); return; }
      const profile = request.transaction!.objectStore(PROFILE);
      const legacy = profile.get(CURRENT);
      legacy.onsuccess = () => {
        const snapshot = legacy.result;
        if (snapshot?.version !== 1) return;
        const ids = new Set<string>();
        for (const item of Array.isArray(snapshot.custom) ? snapshot.custom.slice(0, 32) : []) {
          const reference = migrateReference(item);
          if (!reference || ids.has(reference.id)) continue;
          references.put(reference);
          ids.add(reference.id);
        }
        profile.put({ version: 1, modelRevision: snapshot.modelRevision, feedback: snapshot.feedback, referenceIds: [...ids] }, CURRENT);
      };
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("请关闭其他衣序页面后重试。")); };
  });
}

export async function readLearning(): Promise<LearningSnapshot | null> {
  await saved;
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([PROFILE, REFERENCES], "readonly");
      const profiles = tx.objectStore(PROFILE);
      const profile = profiles.get(CURRENT);
      const rankings = profiles.get(RANKINGS);
      const references = tx.objectStore(REFERENCES).getAll();
      tx.oncomplete = () => {
        const stored = profile.result as StoredProfile | undefined;
        if (!stored) { resolve(null); return; }
        const images = new Map<string, StoredReference>(references.result.map(item => [item.id, item]));
        const ids = Array.isArray(stored.referenceIds) ? stored.referenceIds : [];
        const custom = ids.flatMap(id => images.get(id) ?? []);
        resolve({ version: stored.version, modelRevision: stored.modelRevision, feedback: stored.feedback, custom, rankings: rankings.result });
      };
      tx.onabort = () => reject(tx.error ?? new Error("无法读取学习数据。"));
    });
  } finally { db.close(); }
}

export function writeLearning(snapshot: LearningSnapshot): Promise<void> {
  const write = saved.then(async () => {
    const db = await database();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([PROFILE, REFERENCES], "readwrite");
        const profile = tx.objectStore(PROFILE);
        const references = tx.objectStore(REFERENCES);
        const current = profile.get(CURRENT);
        current.onsuccess = () => {
          const ids = current.result?.referenceIds;
          const previous = new Set<string>(Array.isArray(ids) ? ids : []);
          const referenceIds = snapshot.custom.map(item => item.id);
          for (const item of snapshot.custom) {
            // A reference is immutable for its ID. A vote does not write any photo records.
            if (!previous.delete(item.id)) references.put(item);
          }
          for (const id of previous) references.delete(id);
          const updated: StoredProfile = { version: snapshot.version, modelRevision: snapshot.modelRevision, feedback: snapshot.feedback, referenceIds };
          if (Object.hasOwn(snapshot, "rankings")) profile.put(snapshot.rankings, RANKINGS);
          profile.put(updated, CURRENT);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error("保存未完成。"));
      });
    } finally { db.close(); }
  });
  saved = write.catch(() => undefined);
  return write;
}
