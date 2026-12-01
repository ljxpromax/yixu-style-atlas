import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's native TypeScript runner requires the source extension.
import { MAX_IMAGE_BYTES, TryOnContractError, detectImageMime, readBoundedBody, sameOriginRequest, validateAdapterResult, validateAdapterUrl, validateImage } from "./tryon-contract.ts";

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const pngBase64 = Buffer.from(png).toString("base64");

test("recognizes supported image signatures and rejects MIME spoofing", () => {
  assert.equal(detectImageMime(png), "image/png");
  assert.equal(detectImageMime(Uint8Array.from([255, 216, 255, 224])), "image/jpeg");
  assert.equal(detectImageMime(new TextEncoder().encode("RIFFxxxxWEBP")), "image/webp");
  assert.equal(detectImageMime(new TextEncoder().encode("<svg/>")), null);
  assert.throws(() => validateImage(png, "image/jpeg", "照片"), TryOnContractError);
  assert.throws(() => validateImage(new Uint8Array(), "image/png", "照片"), TryOnContractError);
  assert.throws(() => validateImage(new Uint8Array(MAX_IMAGE_BYTES + 1), "image/png", "照片"), (error: unknown) => error instanceof TryOnContractError && error.status === 413);
});

test("only permits server configured HTTPS endpoints without embedded credentials", () => {
  assert.equal(validateAdapterUrl("https://model.example/try-on"), "https://model.example/try-on");
  for (const url of ["http://model.example/", "https://secret@model.example/", "https://model.example/#token", "javascript:alert(1)"]) {
    assert.equal(validateAdapterUrl(url), null);
  }
});

test("checks browser origin without accepting a substring lookalike", () => {
  assert.equal(sameOriginRequest("https://app.example", "https://app.example/api/try-on"), true);
  assert.equal(sameOriginRequest("https://app.example.evil.test", "https://app.example/api/try-on"), false);
  assert.equal(sameOriginRequest("null", "https://app.example/api/try-on"), false);
  assert.equal(sameOriginRequest(null, "https://app.example/api/try-on"), true);
});

test("caps streamed bodies even when no length header exists", async () => {
  let cancelled = false;
  const source = {
    headers: new Headers(),
    body: new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(3)); controller.enqueue(new Uint8Array(3)); },
      cancel() { cancelled = true; },
    }),
  };
  await assert.rejects(() => readBoundedBody(source, 5), (error: unknown) => error instanceof TryOnContractError && error.status === 413);
  assert.equal(cancelled, true);
});

test("does not trust an understated Content-Length", async () => {
  const source = { headers: new Headers({ "Content-Length": "1" }), body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(6)); controller.close(); } }) };
  await assert.rejects(() => readBoundedBody(source, 5), TryOnContractError);
  const valid = await readBoundedBody(new Response(Uint8Array.from([1, 2, 3])), 3);
  assert.deepEqual(Array.from(valid), [1, 2, 3]);
});

test("accepts inline result images and rejects URLs, malformed base64 and signature mismatch", () => {
  assert.equal(validateAdapterResult({ imageBase64: pngBase64, mimeType: "image/png" }), `data:image/png;base64,${pngBase64}`);
  for (const value of [
    { imageUrl: "https://example.com/result.png" },
    { imageBase64: "not base64!", mimeType: "image/png" },
    { imageBase64: "====", mimeType: "image/png" },
    { imageBase64: "AA=A", mimeType: "image/png" },
    { imageBase64: pngBase64, mimeType: "image/jpeg" },
    { imageBase64: btoa("<svg/>"), mimeType: "image/svg+xml" },
  ]) assert.throws(() => validateAdapterResult(value), TryOnContractError);
});

test("handles a real-world-size result without a recursively repeated base64 matcher", () => {
  const bytes = new Uint8Array(256 * 1024);
  bytes.set(png);
  const imageBase64 = Buffer.from(bytes).toString("base64");
  assert.equal(validateAdapterResult({ imageBase64, mimeType: "image/png" }).length, imageBase64.length + "data:image/png;base64,".length);
});
