# Windows 桌面版

衣序 0.3.1 是 Windows x64 测试版。桌面版内置界面、参考图、FashionSigLIP 视觉模型和运行组件。打开软件不需要网站登录、网页服务器或 Node.js。

## 打开与体验

0.3.1 提供源码预发布。按下面的步骤生成未签名的便携程序，再双击 `releases/YiXu-0.3.1-Windows-x64.exe`。 [GitHub 发布页](https://github.com/ljxpromax/yixu-style-atlas/releases)

1. 在“审美学习”中比较两套穿搭，分别积累“愿意穿”和“喜欢看”的选择。
2. 完成至少两次明确选择，点击“更新我的偏好模型”，训练真实的 768 → 16(tanh) → 1 MLP。
3. 可一次选择多张本机照片，或从衣橱选择一张已保存的照片。内置 FashionSigLIP 会依序离线提取 768 维特征，取消时会保留已添加的参考图。
4. 在“我的衣橱”保存衣物图片、名称与类别。

模型学习的是个人选择的相对排序。初始参考图较少，训练拟合不代表对新图片的预测准确率；二维 PCA 坐标也没有固定的审美语义。**AI 换装模型尚未接入**，当前只能选择和预览人像、衣物图片，不能生成换装结果。

## 本机数据

数据保存在 `%APPDATA%\YiXu-StyleAtlas`，可从软件菜单“衣序 → 打开数据文件夹”查看。该目录独立于网页版，不会自动读取浏览器中的旧记录，也不会自动跨设备同步。便携程序仍把数据写入这个固定目录。

- 偏好、衣橱照片、自选参考图和视觉特征保存在本机；桌面版不会上传这些内容。
- 新版首次打开学习页时会迁移原有记录。回退到旧版桌面程序时，需要使用迁移前备份的数据目录。
- 当前源码在本机保存两种偏好各自的最新排序，离开学习页或重启后可继续查看。新增有效选择后会提示更新，清空学习或移除相关参考图会清除受影响的排序。
- 导出的 JSON 包含对应的档案、选择、特征或当前有效模型权重，**不包含图片**，不能替代完整数据备份。
- 需要备份全部内容时，先退出软件，再复制整个数据目录。删除这个目录会移除本机记录。

## 从源码构建

构建环境需要 Windows x64 与 Node.js 22.13.0 或更新版本。以下下载步骤需要联网，生成的软件使用内置模型运行。

```powershell
npm install
npm run prepare:embeddings
npm run desktop:pack
```

如果安装后缺少 `node_modules/electron/dist/electron.exe`，先运行 `node node_modules/electron/install.js`，再打包。首次 `prepare:embeddings` 会下载固定版本的模型到 `work/model-cache/` 并重算参考图特征；桌面构建会使用该固定版本缓存或已有的 `work/models/marqo-fashionSigLIP/`，并检查权重 SHA-256。

输出目标为 `releases/YiXu-0.3.1-Windows-x64.exe`。开发时也可运行 `npm run desktop:build`、`npm run desktop:start`，直接启动构建后的桌面界面。

可运行以下命令验证离线功能。

```powershell
node desktop/check.mjs releases/YiXu-0.3.1-Windows-x64.exe
```

## 0.3.0 历史验证记录

2026-11-06 对 0.3.0 已完成以下检查：

- 37 项自动化测试、TypeScript 类型检查、网页版生产构建通过。
- 桌面窗口实际打开，首页、参考图片与离线说明正常显示，没有白屏。此次界面检查未覆盖所有交互。
- `win-unpacked/YiXu.exe` 与最终单文件便携程序均完成自检并以 0 退出。在应用 HTTP(S) 请求被禁用的情况下，使用内置 WASM 实际推理得到 768 维特征；与预计算 CPU 特征的余弦相似度约为 **0.985684**。
- MLP 排序学习、IndexedDB 保存与读取及“换装未配置”状态检查通过。自检使用独立数据目录，不会加入用户的偏好记录。
- 检查了 ASAR 中的模型 SHA-256，未混入开发用 `node_modules`。

0.3.0 便携程序的 SHA-256 为 `68a73ed7b6aa4f980b8e652bbf10c93ae429b9b7baa82d4f76c34c8e0de752f7`。优化后源码的复测见 [性能报告](performance.md)。
