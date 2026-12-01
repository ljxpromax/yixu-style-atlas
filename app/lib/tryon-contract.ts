/** The model adapter contract. No provider credentials belong in this module. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 11 * 1024 * 1024;
export const MAX_RESULT_BASE64_CHARS = 12 * 1024 * 1024;
export const MAX_RESULT_RESPONSE_BYTES = MAX_RESULT_BASE64_CHARS + 4096;
export const ACCEPTED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageMimeType = (typeof ACCEPTED_MIME_TYPES)[number];

export class TryOnContractError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status = 400) {
    super(message);
    this.name = "TryOnContractError";
    this.code = code;
    this.status = status;
  }
}

export function detectImageMime(bytes: Uint8Array): ImageMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((value, i) => bytes[i] === value)) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function validateImage(bytes: Uint8Array, declaredType: string, label: string): ImageMimeType {
  if (!bytes.length) {
    throw new TryOnContractError(`${label}不能为空。`, "EMPTY_IMAGE");
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new TryOnContractError(`${label}请控制在 5MB 以内。`, "IMAGE_TOO_LARGE", 413);
  }
  const detectedType = detectImageMime(bytes);
  if (!detectedType || detectedType !== declaredType) {
    throw new TryOnContractError(`${label}请使用有效的 JPG、PNG 或 WebP 图片。`, "INVALID_IMAGE");
  }
  return detectedType;
}

export function sameOriginRequest(origin: string | null, requestUrl: string): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(requestUrl).origin;
  } catch {
    return false;
  }
}

/** Configuration is administrator-controlled; never accept an endpoint from a form. */
export function validateAdapterUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function readBoundedBody(
  source: { body: ReadableStream<Uint8Array> | null; headers: Headers },
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declaredLength = source.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength) || Number(declaredLength) > limit) {
      throw new TryOnContractError("文件内容超过允许大小。", "BODY_TOO_LARGE", 413);
    }
  }
  if (!source.body) return new Uint8Array();
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new TryOnContractError("文件内容超过允许大小。", "BODY_TOO_LARGE", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Return an inline image only; arbitrary URLs from a provider are never fetched. */
export function validateAdapterResult(value: unknown): string {
  if (!value || typeof value !== "object") {
    throw new TryOnContractError("换装服务返回的图片格式无效。", "INVALID_PROVIDER_RESULT", 502);
  }
  const result = value as { imageBase64?: unknown; mimeType?: unknown };
  const { imageBase64, mimeType } = result;
  if (
    typeof imageBase64 !== "string" ||
    !imageBase64.length || imageBase64.length > MAX_RESULT_BASE64_CHARS ||
    imageBase64.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(imageBase64) ||
    (imageBase64.includes("=") && !["=", "=="].includes(imageBase64.slice(imageBase64.indexOf("=")))) ||
    typeof mimeType !== "string" ||
    !ACCEPTED_MIME_TYPES.includes(mimeType as ImageMimeType)
  ) {
    throw new TryOnContractError("换装服务返回的图片格式无效。", "INVALID_PROVIDER_RESULT", 502);
  }
  // Check a small signature prefix without allocating a second full result buffer.
  let prefix: string;
  try {
    prefix = atob(imageBase64.slice(0, 24));
  } catch {
    throw new TryOnContractError("换装服务返回的图片格式无效。", "INVALID_PROVIDER_RESULT", 502);
  }
  const bytes = Uint8Array.from(prefix, (char) => char.charCodeAt(0));
  if (detectImageMime(bytes) !== mimeType) {
    throw new TryOnContractError("换装服务返回的图片格式无效。", "INVALID_PROVIDER_RESULT", 502);
  }
  return `data:${mimeType};base64,${imageBase64}`;
}
