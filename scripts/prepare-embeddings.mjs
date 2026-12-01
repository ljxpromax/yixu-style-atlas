/** Reproduce actual FashionSigLIP features. No hand-authored style coordinates are used. */
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { AutoProcessor, SiglipVisionModel, RawImage, env } from '@huggingface/transformers';
// Use the encoder's own Sharp version: loading two libvips versions in one Windows
// process can cause decoder/colourspace errors.
const sharp = createRequire(import.meta.resolve('@huggingface/transformers'))('sharp');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const id = 'Marqo/marqo-fashionSigLIP';
const revision = 'c56244cc94f92419e8369fa71efdaf403b124ce8';
const localModel = process.argv.find(arg => arg.startsWith('--local-model='))?.slice('--local-model='.length);
const modelPath = localModel ? path.resolve(root, localModel) : id;
const options = { revision, dtype: 'q8', device: 'cpu', local_files_only: !!localModel };
env.cacheDir = path.join(root, 'work', 'model-cache');
if (localModel) env.allowRemoteModels = false;
const ids = ['quiet-tailoring', 'natural-softness', 'everyday-city', 'outdoor-utility', 'soft-romance', 'experimental-shape', 'colour-energy', 'warm-vintage'];
const sourcePath = path.join(root, 'public', 'images', 'style-lookbook.png');
const source = await readFile(sourcePath);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const expectedHashes = {
  'config.json': '263c127b4cdd236c335fdc4e53933f2764cab2e901ead8d5299fb356967b58c0',
  'preprocessor_config.json': '6c3b28abcf2e5e59bef07831f580e125100c15aabe23ed06f5565fe620e51dd8',
  'onnx/vision_model_quantized.onnx': 'f1009cfce0eedd409f601e8351eedab72e8529641105eee6517821a9a634a2f4',
};
if (localModel) {
  for (const [file, expected] of Object.entries(expectedHashes)) {
    if (hash(await readFile(path.join(modelPath, file))) !== expected) throw new Error(`${file} does not match the pinned model revision.`);
  }
}
const metadata = await sharp(source).metadata();
if (metadata.width !== 1536 || metadata.height !== 1024) throw new Error('Unexpected source sheet dimensions; review crop bounds.');
await mkdir(path.join(root, 'public', 'images', 'looks'), { recursive: true });
await mkdir(path.join(root, 'public', 'data'), { recursive: true });
const processor = await AutoProcessor.from_pretrained(modelPath, options);
const model = await SiglipVisionModel.from_pretrained(modelPath, options);
const items = [];
try {
  for (let index = 0; index < ids.length; index++) {
    const row = Math.floor(index / 4);
    const crop = { left: (index % 4) * 384, top: row ? 489 : 0, width: 384, height: row ? 535 : 489 };
    const image = `/images/looks/${ids[index]}.webp`;
    const outputPath = path.join(root, 'public', image);
    const bytes = await sharp(source).extract(crop).webp({ quality: 92 }).toBuffer();
    await writeFile(outputPath, bytes);
    const inputs = await processor(await RawImage.read(outputPath));
    const output = await model(inputs);
    const vector = Array.from(output.image_embeds.data, Number);
    const norm = Math.hypot(...vector);
    if (vector.length !== 768 || !Number.isFinite(norm) || norm <= 0 || !vector.every(Number.isFinite)) throw new Error(`Invalid model output for ${ids[index]}`);
    const embedding = vector.map(value => Number((value / norm).toPrecision(9)));
    items.push({ id: ids[index], image, sha256: hash(bytes), crop, embedding });
    console.log(`Encoded ${index + 1}/${ids.length}: ${ids[index]} (${embedding.length} dimensions)`);
  }
} finally {
  await model.dispose();
}
const data = {
  schemaVersion: 1,
  model: { id, revision, dtype: 'q8', dimensions: 768, normalization: 'l2', library: '@huggingface/transformers@3.8.1', pipeline: 'SiglipVisionModel.image_embeds', preparationDevice: 'cpu', browserDevice: 'wasm', weightsFile: 'onnx/vision_model_quantized.onnx', weightsBytes: 93973443, weightsSha256: expectedHashes['onnx/vision_model_quantized.onnx'] },
  source: { path: '/images/style-lookbook.png', sha256: hash(source), width: metadata.width, height: metadata.height, crop: '4 columns of 384px; row boundary at y=489; WebP quality=92; inference on the saved WebP bytes', generated: true },
  items,
};
await writeFile(path.join(root, 'public', 'data', 'look-embeddings.json'), `${JSON.stringify(data)}\n`);
console.log('Saved public/data/look-embeddings.json. All vectors are actual model inference outputs.');
