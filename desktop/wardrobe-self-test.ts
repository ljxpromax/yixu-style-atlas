import { deleteGarment, getGarmentImage, getGarmentPage, saveGarment, WARDROBE_PAGE_SIZE } from "../app/lib/storage";

export async function verifyWardrobe() {
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 720;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#738267";
  context.fillRect(100, 120, 400, 480);
  const dataUrl = canvas.toDataURL("image/png");
  const original = await (await fetch(dataUrl)).blob();
  const records = Array.from({ length: WARDROBE_PAGE_SIZE * 2 + 1 }, (_, i) => ({
    id: `legacy-${i}`, name: `旧衣物 ${i}`, category: i % 2 ? "上装" : "外套", color: "绿",
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    image: i === 0 ? "https://example.invalid/garment.png" : dataUrl,
  }));
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("yixu-wardrobe-v1", 1);
    request.onupgradeneeded = () => {
      const garments = request.result.createObjectStore("garments", { keyPath: "id" });
      for (const record of records) garments.add(record);
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });

  const picker = await getGarmentPage({ index: 2, thumbnails: false });
  if (picker.items.length !== 1 || picker.items[0].id !== "legacy-0" || picker.items[0].thumbnail !== undefined) {
    throw new Error("The picker did not return metadata only for the requested page");
  }
  const first = await getGarmentPage();
  const second = await getGarmentPage({ index: 1 });
  const filtered = await getGarmentPage({ category: "上装" });
  const empty = await getGarmentPage({ category: "鞋履" });
  const actualIds = [...first.items, ...second.items, ...picker.items].map(item => item.id);
  if (first.total !== records.length || first.items.length !== WARDROBE_PAGE_SIZE ||
    actualIds.join() !== records.map(item => item.id).reverse().join() ||
    filtered.matching !== WARDROBE_PAGE_SIZE || filtered.items.some(item => item.category !== "上装") ||
    empty.items.length !== 0 || empty.total !== records.length) {
    throw new Error("Legacy records did not keep their order, counts, or category filter");
  }

  const thumbnail = first.items[0].thumbnail;
  if (!thumbnail || thumbnail.size >= original.size) throw new Error("Legacy thumbnail was not generated");
  const bitmap = await createImageBitmap(thumbnail);
  const expectedSize = bitmap.width === 400 && bitmap.height === 480;
  bitmap.close();
  if (!expectedSize) throw new Error("Thumbnail dimensions were not bounded");

  const expected = new Uint8Array(await original.arrayBuffer());
  const compareOriginal = async (id: string) => {
    const image = await getGarmentImage(id);
    const bytes = new Uint8Array(await image.arrayBuffer());
    if (image.type !== original.type || bytes.length !== expected.length || !bytes.every((byte, i) => byte === expected[i])) {
      throw new Error("Try-on did not receive the original photo bytes");
    }
  };
  await compareOriginal(first.items[0].id);
  await getGarmentImage("legacy-0").then(() => {
    throw new Error("An unexpected URL was accepted as a legacy photo");
  }, error => {
    if (!(error instanceof Error) || !error.message.includes("暂时无法读取")) throw error;
  });

  const newGarment = { id: "new-wardrobe", name: "新衣物", category: "鞋履", color: "", createdAt: new Date().toISOString() };
  await saveGarment(newGarment, original);
  const recent = await getGarmentPage();
  if (recent.items[0]?.id !== newGarment.id || !recent.items[0].thumbnail) throw new Error("New thumbnail was not saved");
  await compareOriginal(newGarment.id);
  await deleteGarment(newGarment.id);
  await deleteGarment("legacy-0");
  const last = await getGarmentPage({ index: 99 });
  if (last.total !== WARDROBE_PAGE_SIZE * 2 || last.index !== 1 ||
    last.items.some(item => item.id === "legacy-0" || item.id === newGarment.id)) {
    throw new Error("Deletion and pagination did not agree on the remaining records");
  }
  return true;
}
