import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import {
  ACCEPTED_MIME_TYPES,
  MAX_IMAGE_BYTES,
  MAX_REQUEST_BYTES,
  MAX_RESULT_RESPONSE_BYTES,
  TryOnContractError,
  readBoundedBody,
  sameOriginRequest,
  validateAdapterResult,
  validateAdapterUrl,
  validateImage,
} from "../../lib/tryon-contract";

export const dynamic = "force-dynamic";

function configuration() {
  const values = env as unknown as Record<string, unknown>;
  const rawUrl = typeof values.TRYON_API_URL === "string" ? values.TRYON_API_URL.trim() : "";
  const key = typeof values.TRYON_API_KEY === "string" ? values.TRYON_API_KEY.trim() : "";
  const label = typeof values.TRYON_PROVIDER_LABEL === "string" ? values.TRYON_PROVIDER_LABEL.trim().slice(0, 60) : "";
  const url = validateAdapterUrl(rawUrl);
  return { url, key, providerLabel: label || "换装模型服务", configured: Boolean(url && key) };
}

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function GET() {
  if (!(await getChatGPTUser())) {
    return json({ error: "请先登录，再查看换装服务。", code: "UNAUTHENTICATED" }, 401);
  }
  const config = configuration();
  return json({
    configured: config.configured,
    providerLabel: config.providerLabel,
    maxFileBytes: MAX_IMAGE_BYTES,
    acceptedMimeTypes: ACCEPTED_MIME_TYPES,
    message: config.configured ? "换装服务已配置。" : "尚未连接换装模型。你可以先准备人像与服装照片。",
  });
}

export async function POST(request: Request) {
  if (!(await getChatGPTUser())) {
    return json({ error: "请先登录，再使用换装功能。", code: "UNAUTHENTICATED" }, 401);
  }
  if (!sameOriginRequest(request.headers.get("origin"), request.url) || request.headers.get("sec-fetch-site") === "cross-site") {
    return json({ error: "请从当前网站提交换装请求。", code: "INVALID_ORIGIN" }, 403);
  }
  const config = configuration();
  if (!config.configured || !config.url) {
    return json({ error: "尚未连接换装模型，请完成服务配置后再生成。", code: "MODEL_NOT_CONFIGURED" }, 503);
  }
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    return json({ error: "请通过图片上传表单提交。", code: "INVALID_CONTENT_TYPE" }, 415);
  }

  try {
    // The stream is bounded even when Content-Length is omitted or understated.
    const body = await readBoundedBody(request, MAX_REQUEST_BYTES);
    let form: FormData;
    try {
      form = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
    } catch {
      throw new TryOnContractError("图片表单无法读取，请重新选择照片。", "INVALID_FORM");
    }
    if (form.get("consent") !== "true") {
      throw new TryOnContractError("请确认你有权使用照片，并同意发送至换装服务。", "CONSENT_REQUIRED");
    }
    const person = form.get("person");
    const garment = form.get("garment");
    if (!(person instanceof File) || !(garment instanceof File)) {
      throw new TryOnContractError("请同时上传人像与服装照片。", "IMAGES_REQUIRED");
    }
    if (person.size > MAX_IMAGE_BYTES || garment.size > MAX_IMAGE_BYTES) {
      throw new TryOnContractError("每张照片请控制在 5MB 以内。", "IMAGE_TOO_LARGE", 413);
    }
    const [personBytes, garmentBytes] = await Promise.all([
      person.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
      garment.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
    ]);
    const personMime = validateImage(personBytes, person.type, "人像照片");
    const garmentMime = validateImage(garmentBytes, garment.type, "服装照片");
    const outgoing = new FormData();
    const extension = (mime: string) => mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
    outgoing.set("person", new File([personBytes], `person.${extension(personMime)}`, { type: personMime }));
    outgoing.set("garment", new File([garmentBytes], `garment.${extension(garmentMime)}`, { type: garmentMime }));
    outgoing.set("consent", "true");

    const response = await fetch(config.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.key}`, Accept: "application/json" },
      body: outgoing,
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "换装服务暂时未能完成，请稍后再试。", code: "PROVIDER_ERROR" }, 502);
    }
    const resultBytes = await readBoundedBody(response, MAX_RESULT_RESPONSE_BYTES);
    let result: unknown;
    try {
      result = JSON.parse(new TextDecoder().decode(resultBytes));
    } catch {
      throw new TryOnContractError("换装服务返回的图片格式无效。", "INVALID_PROVIDER_RESULT", 502);
    }
    return json({ imageDataUrl: validateAdapterResult(result) });
  } catch (error) {
    if (error instanceof TryOnContractError) return json({ error: error.message, code: error.code }, error.status);
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      return json({ error: "本次换装等待超时，请稍后重试。", code: "PROVIDER_TIMEOUT" }, 504);
    }
    // Never serialize the provider response, image payload, environment or error object.
    return json({ error: "暂时无法连接换装服务，请稍后再试。", code: "PROVIDER_UNAVAILABLE" }, 502);
  }
}
