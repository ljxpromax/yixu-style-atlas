# 换装服务接入

当前原型尚未连接换装模型，也不会生成或展示模拟的换装结果。风格参考图与真实上传后的换装结果是两类不同内容。配置完成前，`GET /api/try-on` 的 `configured` 为 `false`，生成请求返回 503。

## 配置

在 Sites 的服务端运行时环境配置以下名称；本地开发可使用未跟踪的 `.dev.vars`。不要把值写进源码、浏览器、`.openai/hosting.json` 或聊天消息。

| 环境变量 | 用途 |
| --- | --- |
| `TRYON_API_URL` | 固定的 HTTPS 模型适配器地址，不接受浏览器传入的地址 |
| `TRYON_API_KEY` | 由后端加进 `Authorization: Bearer …` 的服务端密钥 |
| `TRYON_PROVIDER_LABEL` | 可选的服务显示名称，最多 60 字符 |

这是一份通用适配器协议，并不假定任意模型供应商具有相同原生 API。接入 CatVTON、Leffa 或其他模型时，需要一个遵守下述协议的服务适配器。使用前分别核对模型权重、代码、第三方组件、数据与供应商的授权。当前源代码没有下载或集成这些模型。

## 浏览器 API

两个端点均使用 starter 的 `getChatGPTUser()` 校验由 Sites 提供的登录身份；未登录返回 401。私有站点的访问控制仍由 Sites 执行。后端不另建密码或令牌系统。

- `GET /api/try-on` 返回 `{ configured, providerLabel, maxFileBytes, acceptedMimeTypes, message }`，不返回服务地址或密钥。这里的“已配置”仅表示服务端配置完整，不表示模型已通过可用性测试。
- `POST /api/try-on` 使用 multipart/form-data，字段为 `person`、`garment` 两个 File，以及 `consent="true"`。用户应确认有权使用照片，并同意将照片发送至所显示的模型服务。
- 成功返回 `{ "imageDataUrl": "data:image/png;base64,…" }`。
- 失败返回 `{ "error": "可展示的中文提示", "code": "稳定错误代码" }`。未配置为 503，未登录为 401，跨域为 403，图片或表单无效为 400，超限为 413，模型失败为 502，等待超时为 504。

## 模型适配器协议

后端向固定配置地址发送一次 POST，不进行自动重试，不跟随重定向：

```text
Authorization: Bearer <server-secret>
Accept: application/json
Content-Type: multipart/form-data; boundary=<generated-by-fetch>

person: File
garment: File
consent: "true"
```

适配器在成功时返回 HTTP 2xx JSON：

```json
{
  "imageBase64": "<不含 data: 前缀的标准 base64>",
  "mimeType": "image/png"
}
```

`mimeType` 仅允许 `image/jpeg`、`image/png`、`image/webp`。不支持任意结果 URL，后端不会代用户抓取模型返回的链接。异步任务式供应商需要在适配器内完成创建和查询，并在 90 秒等待窗口内返回结果；后续版本可扩展任务队列。

## 数据与边界

- 每个输入文件最多 5 MiB，整体 multipart 请求最多 11 MiB；即使 Content-Length 缺失或被低报，服务端也按实际流大小截断。
- 输入 MIME 必须与 JPEG、PNG、WebP 文件签名一致。此处检查签名，不等同于完整图片解码或恶意文件扫描。
- 结果 base64 最多 12 MiB 字符，响应体有独立上限，结果签名也会复核。
- 模型请求仅在身份、用户同意、来源、类型与大小检查通过后发生。没有配置时不会发送图片。
- 这条 API 不落盘、不写数据库、不打印照片或服务商原始错误；结果通过不缓存的 JSON 返回浏览器。第三方保留政策由所接服务决定，正式连接前应在用户同意文案中补充。
- 原型没有分布式配额、计费、内容审核、结果持久化或生产监控。正式多用户服务需要把这些能力接在模型调用前后；不要把本地参考图称为用户的 AI 换装结果。

## 验证

在项目目录运行：

```text
node --experimental-strip-types --test app/lib/tryon-contract.test.ts
```

测试覆盖图片伪装、输入大小、流式大小绕过、同源检查、固定 HTTPS 地址与结果格式；不消耗模型额度，也不向外部服务上传照片。
