# 衣序 · Style Atlas

一个中文个人风格学习原型。用固定版本的 FashionSigLIP 提取真实图片特征，通过用户的两套穿搭比较，在浏览器或桌面软件中训练 MLP 学习“喜欢看”和“愿意穿”两类偏好；同时保留可解释的人工参考坐标、本地衣橱和换装服务接入入口。

Windows / Web · 本地视觉特征提取 · 双通道穿搭偏好学习

Style Atlas learns two separate outfit rankings from your pairwise choices: what you like to see and what you would wear. The Windows build runs the vision encoder and preference model offline. The browser version keeps your wardrobe and preferences on your device.

![衣序的八套示例穿搭](public/images/style-lookbook.png)

[快速启动](#网页版本地运行) · [Windows 构建](docs/desktop.md) · [性能实测](docs/performance.md) · [MIT 许可证](LICENSE)

## Windows 桌面版

桌面版内置 FashionSigLIP，可离线分析图片、训练 MLP 和保存衣橱，无需网站登录、服务器或 Node.js。当前 Windows x64 版本为 0.3.1，GitHub 提供源码预发布。按构建说明生成未签名的便携程序后，双击即可运行。 [GitHub 发布页](https://github.com/ljxpromax/yixu-style-atlas/releases) · [桌面构建说明](docs/desktop.md)

数据保存在 `%APPDATA%\YiXu-StyleAtlas`，和网页版分开。当前源码会保存每种偏好的最新排序，重新打开软件可继续查看。导出档案不含图片。**换装模型尚未连接。** 使用方法、数据备份与构建命令见 [桌面版说明](docs/desktop.md)。

## 网页版本地运行

需要 Node.js **22.13.0 或更新版本**；当前验证环境为 Node.js 24。在项目目录运行：

```sh
npm ci
npm run dev
```

打开终端打印的 Local 地址，默认从 `http://localhost:5173` 开始。需要指定端口时使用 `npm run dev -- --port 5174`。

```sh
npm test
npm run typecheck
npm run build
```

测试涵盖 MLP 反向传播的数值梯度校验、非线性学习、双通道隔离、图片隔离验证、PCA、风格选择边界与换装接口约束。`npm start` 可在构建后通过本地 Wrangler 运行 Worker；它不会部署站点。

## 当前可体验的功能

- **审美学习**：两套穿搭 A/B 比较，分别积累两类偏好。可回看跳过的比较、修改最近记录或撤销上一票。训练 768 → 16(tanh) → 1 的 MLP 后会保存排序和二维 PCA 投影所需的数据，新增有效选择后可继续查看上次结果。
- **自己的参考图**：最多 32 张，可批量添加本地照片或从衣橱选图，支持取消队列。浏览器按需下载约 94 MB 模型及运行组件，在本地提取特征，照片留在当前设备。
- **验证与导出**：数据足够时按图片隔离训练/验证集，与线性基线比较；导出视觉特征、选择与当前有效模型权重，不含图片。
- **参考图册**：浏览八组 AI 生成的穿搭参考图，筛选风格、打开详情，分别标记“喜欢看”“愿意穿”。
- **参考坐标**：按参考图的人工四维标注取选择均值，展示视觉表达、配色对比、线条轮廓、穿着廓形；支持手动调整“愿意穿”的坐标、还原、重新探索和导出 JSON 档案。
- **我的衣橱**：上传自己的衣物图片，手动填写名称、类别、颜色，筛选、删除，并将单品带入换装页面。
- **AI 换装入口**：准备人像和衣物图片、确认授权与发送同意；只有服务配置完整后，才允许提交生成请求。

审美学习使用真实 FashionSigLIP 特征与 MLP 训练，未用人工四维坐标作为训练目标。初始只有 8 张 AI 生成参考图，少量选择容易过拟合，尚未证明稳定的真实用户偏好预测能力。训练拟合不能视为泛化准确率。独立评估模型留出整张图片，最终排序模型则使用所有有效选择。

参考坐标仍由人工标注与均值产生，与 MLP 输出明确分开。PCA 的轴没有固定审美语义，二维距离只能保留部分表示差异。未做人体或外貌分析。

## 网页版数据保存在哪里

- 风格选择和手动调整保存在当前站点、当前浏览器的 `localStorage`。
- 衣橱原图与手工标签保存在当前浏览器的 `IndexedDB`。打开衣橱后每页读取最多 12 项，列表显示缩略图。把衣物选入换装时才读取原图。
- 学习反馈、自选图片、视觉特征和已训练的偏好模型保存在 `IndexedDB`。新选择会将上次排序标为待更新。清空学习数据或移除该结果涉及的参考图会清除相应排序。
- 学习模型下载来自 Hugging Face；不会自动向该服务发送用户图片。取消分析会停止等待并丢弃结果，已经开始的模型下载可能继续。
- 数据不会自动跨设备同步，也没有服务端衣橱数据库。清除浏览器站点数据会删除这些本地记录。
- 导出档案包含选择、坐标与调整，**不包含衣橱图片**。
- 换装页面所选人像只在页面内存中预览。配置模型、勾选同意并点击生成后，两张图片才通过后端发送给模型适配器；这条后端 API 不落盘、不保存结果、不记录图片内容。

## 身份与服务端密钥

托管版本由 Sites 的私有访问控制和 ChatGPT 登录管理访问；受保护的换装端点通过 `getChatGPTUser()` 校验平台提供的身份。此原型没有另建密码或 JWT 系统。

portable 本地开发环境仅在 loopback 上提供模拟登录：访问 `/signin-with-chatgpt?return_to=/` 后以测试身份登录，访问 `/signout-with-chatgpt?return_to=/` 退出。该模拟机制不会进入生产构建，本地构建后的 `npm start` 也不模拟登录。不要把开发模拟身份当成正式认证。

## 换装模型尚未连接

当前没有配置真实换装模型或供应商凭证，也不会用示例图冒充换装结果。`/api/try-on` 提供通用适配器协议，不是任意供应商 API 的即插即用封装：

- `GET` 仅报告配置是否完整，不会主动调用模型验证可用性。
- `POST` 接收 `person`、`garment` 与 `consent=true`；未配置返回 503，未登录返回 401。
- 服务端通过 `TRYON_API_URL`、`TRYON_API_KEY`、可选的 `TRYON_PROVIDER_LABEL` 连接固定 HTTPS 服务。凭证不进入浏览器、源码或托管清单。
- 适配器需要返回内联 base64 图片。接口拒绝任意结果 URL、重定向、超限和图片签名不匹配的内容，不自动重试可能产生费用的请求。

完整字段、限制和接入方式见 [换装接入文档](docs/tryon-integration.md)。正式多用户使用前还需补充配额、计费、模型侧数据保留说明和监控。

## 图片与实现参考

参考图使用内置 imagegen 生成；它们是示例搭配，不是用户照片或试穿结果。最终提示词、尺寸与资源位置见 [图片说明](docs/assets.md)。

本项目是独立的交互原型。FashionSigLIP 已集成；以下其余项目用于前期研究，换装模型仍未接入：

| 参考项目 | 借鉴方向 | 已查到的许可情况 |
| --- | --- | --- |
| [wardrowbe](https://github.com/Anyesh/wardrowbe) | 衣橱、偏好反馈、账户与推荐流程 | 仓库 MIT |
| [Marqo-FashionCLIP](https://github.com/marqo-ai/marqo-FashionCLIP) | 已集成冻结的 FashionSigLIP q8 视觉编码器 | 仓库 Apache-2.0；公开 FashionSigLIP 模型卡也标 Apache-2.0 |
| [CatVTON](https://github.com/Zheng-Chong/CatVTON) | 非商业换装原型与效果评测 | 官方代码和权重 CC BY-NC-SA 4.0 |
| [Leffa](https://github.com/franciszzj/Leffa) | 换装、姿态迁移的效果对照 | 仓库与模型卡标 MIT；第三方组件和数据需分别检查 |

上述记录来自 2026-10-29 的公开仓库和模型卡阅读，不代表完整依赖或数据已获同一授权。后续使用具体代码、权重、数据或商业接口时，应以所用版本的完整条款为准。

## 主要源码

- `app/style-atlas.tsx`：导航、参考坐标、衣橱与换装流程。
- `app/preference-lab.tsx`：偏好学习页面、比较反馈、训练和验证展示。
- `app/lib/preference-mlp.ts`：纯 TypeScript MLP、解析反向传播、Adam、L2、图片隔离验证与线性基线。
- `app/lib/visual-encoder.ts`：固定版本模型的浏览器推理。
- `app/lib/latent-map.ts`：Jacobi 特征分解的 PCA 可视化。
- `scripts/prepare-embeddings.mjs`：初始图片特征的可重复预计算。
- `app/lib/style-model.ts`：参考图标注、偏好清洗、坐标与说明。
- `app/lib/storage.ts`：浏览器衣橱存储。
- `app/api/try-on/route.ts`：受保护的模型适配器代理。
- `app/lib/tryon-contract.ts`：换装输入输出约束。

技术栈为 React、TypeScript、Vinext/Vite 与 Cloudflare Workers，保留 Sites 的构建与私有身份集成。无需配置 D1 或 R2 即可体验当前的浏览器本地功能。

## 模型实现与复现

- [MLP 数学与测试](docs/mlp-math.md)
- [视觉编码器、固定版本与重现](docs/visual-encoder.md)

首次构建网站无需重新下载模型：初始特征已随 `public/data/look-embeddings.json` 提供。需要重新生成时运行 `npm run prepare:embeddings`；实际模型权重缓存在忽略的 `work/` 中，不进入网页发布包；桌面发布包会内置模型权重。


## 参与与许可

欢迎在 Issues 分享你的使用场景、硬件、耗时或可复现的问题。如果衣序对你有用，欢迎点 Star。

项目原创代码采用 [MIT](LICENSE)。[FashionSigLIP 模型](https://huggingface.co/Marqo/marqo-fashionSigLIP)及其他第三方组件遵循各自许可。源码保留了 [shadcn/ui](vendor/shadcn-tailwind-4.13.0.LICENSE.md)、[Sites Vite 插件](scripts/vite/sites-vite-plugin.LICENSE)和 [ONNX Runtime](desktop/licenses/ONNX-Runtime-MIT.txt)的许可声明。
