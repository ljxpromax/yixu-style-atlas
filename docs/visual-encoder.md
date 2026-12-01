# 真实图片特征：FashionSigLIP

本版本使用固定的预训练视觉编码器，将参考图和用户自选图片转为 768 维 L2 归一化向量。向量来自模型推理，不使用人工四维风格坐标，不把图册 ID 当作特征。编码器本身不在本产品中训练；个人偏好 MLP 在这些特征之上学习。

## 固定来源

- 模型：[Marqo/marqo-fashionSigLIP](https://huggingface.co/Marqo/marqo-fashionSigLIP)
- 固定版本：`c56244cc94f92419e8369fa71efdaf403b124ce8`
- 库：`@huggingface/transformers@3.8.1`
- 模型类：`SiglipVisionModel`，输出 `image_embeds`
- 权重：`onnx/vision_model_quantized.onnx`，q8，93,973,443 字节（约 94 MB）
- 权重 SHA-256：`f1009cfce0eedd409f601e8351eedab72e8529641105eee6517821a9a634a2f4`
- [固定版本文件](https://huggingface.co/Marqo/marqo-fashionSigLIP/tree/c56244cc94f92419e8369fa71efdaf403b124ce8)
- 官方模型页标注 Apache-2.0；保留模型来源，不宣称已验证整个产品的商业许可。

官方模型卡的 Transformers.js 示例使用 `AutoProcessor`、`SiglipVisionModel` 和 `RawImage` 提取图片向量。本实现只加载视觉编码器，不加载文本模型，不执行 Python 自定义远程代码。处理器将图片转为 RGB、缩放至 224×224，并按固定配置归一化。模型的内部 768 个维度没有自动命名为“柔和”“鲜明”等人类语义。

## 参考图预计算

`scripts/prepare-embeddings.mjs` 从已有 AI 图册中裁出八张 WebP 图片。原图 1536×1024，每列 384 像素，两行分界为 y=489。它对**写出的 WebP 字节**逐张推理，保存至 `public/data/look-embeddings.json`。该 JSON 含模型版本、权重散列、原图散列、各图片散列、裁图范围和实际特征。模型权重只缓存于被忽略的 `work/`，不会装入部署包。

在项目目录执行：

```powershell
node scripts/prepare-embeddings.mjs
```

此命令从固定 Hugging Face 版本下载配置与权重，缓存到 `work/model-cache`。若环境只能通过系统代理下载文件，可先将上述固定版本的 `config.json`、`preprocessor_config.json`、`onnx/vision_model_quantized.onnx` 下载到同一目录，再执行：

```powershell
node scripts/prepare-embeddings.mjs --local-model=work/models/marqo-fashionSigLIP
```

离线模式会先验证这三个文件的 SHA-256，避免将错误权重标成此固定版本。脚本使用 Transformers 自带的 Sharp 版本，避免 Windows 同进程加载不同 libvips 版本导致图片解码失败。

## 浏览器端自选图片

`extractImageEmbedding(dataUrl, onProgress?, signal?)` 返回真实的 `number[768]`。调用前，界面需要说明首次下载约 94 MB 权重及额外运行组件；普通参考图使用预计算特征，不触发大模型下载。

浏览器使用同一固定版本、q8 权重和处理器，选择单线程 WASM，无需 GPU 或跨域隔离响应头。模型通过 Hugging Face 下载，ONNX 运行组件由 Transformers.js 的默认发布源加载；用户图片以本地 data URL 送入模型，不传至这些服务。模型文件可由浏览器缓存复用。开发机器预计算采用 ONNX CPU 后端，浏览器采用 WASM 后端；解码器与后端数值差异可能带来小幅浮点差异，不应依赖逐位一致。

进度回调：

```ts
type EncoderProgress = {
  stage: 'loading' | 'download' | 'ready' | 'encoding';
  message: string;
  progress?: number; // 0–100，权重下载百分比
  loaded?: number;
  total?: number;
};
```

取消会立即结束调用者等待并丢弃结果。Transformers.js 3.8.1 不公开内部下载/推理的 AbortSignal，因此已经开始的下载或一次推理可能继续完成；界面不能声称已停止网络流量。失败会清除加载状态，允许重试。`disposeVisualEncoder()` 等待正在执行的推理后释放模型内存，应在取消 UI 任务之后使用。

## 已验证与限制

实际执行八张图片推理，全部输出 768 个有限数值，L2 范数在浮点容差内为 1；各图片与源图散列已记录。TypeScript 检查通过。预计算不等于个性化训练，也不构成偏好准确率评估。八张生成参考图只用于功能起步，用户需补充更丰富的真实穿搭和选择，才能检验跨图片泛化。

模型原始任务是时尚检索，不能由特征向量直接断言一个人的性格、外貌优劣、真实穿着舒适度或衣物合身程度。
