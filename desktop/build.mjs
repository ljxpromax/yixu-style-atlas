import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.chdir(project);
const result=spawnSync(process.execPath,['node_modules/vite/bin/vite.js','build','--config','desktop/vite.config.mjs'],{stdio:'inherit'});
if(result.status!==0)process.exit(result.status||1);
const target=path.join(project,'.desktop-build/app');
for(const name of ['main.cjs','preload.cjs','protocol-path.cjs'])await fs.copyFile(path.join(project,'desktop',name),path.join(target,name));
await fs.writeFile(path.join(target,'package.json'),JSON.stringify({name:'yixu-desktop',productName:'衣序',version:'0.3.1',description:'个人风格探索与离线神经网络偏好学习',author:'Style Atlas contributors',main:'main.cjs'},null,2));
const candidates=['work/models/marqo-fashionSigLIP','work/model-cache/Marqo/marqo-fashionSigLIP/c56244cc94f92419e8369fa71efdaf403b124ce8'].map(dir=>path.join(project,dir));
let cache;
for(const dir of candidates){try{await fs.access(path.join(dir,'onnx/vision_model_quantized.onnx'));cache=dir;break;}catch{}}
if(!cache)throw new Error('Model cache is missing. Run npm run prepare:embeddings first.');
for(const [file,sha] of Object.entries({
  'config.json':'263c127b4cdd236c335fdc4e53933f2764cab2e901ead8d5299fb356967b58c0',
  'preprocessor_config.json':'6c3b28abcf2e5e59bef07831f580e125100c15aabe23ed06f5565fe620e51dd8',
  'onnx/vision_model_quantized.onnx':'f1009cfce0eedd409f601e8351eedab72e8529641105eee6517821a9a634a2f4'
}))if(createHash('sha256').update(await fs.readFile(path.join(cache,file))).digest('hex')!==sha)throw new Error(`Unexpected model file: ${file}`);
const modelTarget=path.join(target,'renderer/models/Marqo/marqo-fashionSigLIP');
await fs.mkdir(path.join(modelTarget,'onnx'),{recursive:true});
for(const file of ['config.json','preprocessor_config.json','onnx/vision_model_quantized.onnx'])await fs.copyFile(path.join(cache,file),path.join(modelTarget,file));
const wasmTarget=path.join(target,'renderer/wasm');await fs.mkdir(wasmTarget,{recursive:true});
const wasmSource=path.join(project,'node_modules/onnxruntime-web/dist');
const sharedWasm='ort-wasm-simd-threaded.jsep.wasm';
const sameWasm=(await fs.readFile(path.join(wasmTarget,sharedWasm))).equals(await fs.readFile(path.join(wasmSource,sharedWasm)));
if(!sameWasm)throw new Error('Bundled and runtime ONNX WASM differ.');
for(const file of ['ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'])await fs.copyFile(path.join(wasmSource,file),path.join(wasmTarget,file));
const notices='FashionSigLIP model: Marqo/marqo-fashionSigLIP\nRevision: c56244cc94f92419e8369fa71efdaf403b124ce8\nLicense: Apache-2.0\nhttps://huggingface.co/Marqo/marqo-fashionSigLIP\nModel supplied unmodified; embeddings derived from application reference images.\nTransformers.js: Hugging Face, Apache-2.0\nONNX Runtime: Microsoft, MIT\nElectron: Electron contributors, MIT; Chromium third-party licenses included by Electron.\n';
await fs.writeFile(path.join(target,'THIRD-PARTY-NOTICES.txt'),notices);
await fs.copyFile(path.join(project,'node_modules/@huggingface/transformers/LICENSE'),path.join(target,'LICENSE-FashionSigLIP-Apache-2.0.txt'));
await fs.copyFile(path.join(project,'desktop/licenses/ONNX-Runtime-MIT.txt'),path.join(target,'LICENSE-ONNX-Runtime.txt'));
const licenseTarget=path.join(target,'licenses');await fs.mkdir(licenseTarget,{recursive:true});
for(const name of ['react','react-dom','scheduler','lucide-react','tailwindcss','@huggingface/transformers','@huggingface/jinja','protobufjs','flatbuffers','long','platform']){
  const dir=path.join(project,'node_modules',name);
  const metadata=JSON.parse(await fs.readFile(path.join(dir,'package.json'),'utf8'));
  const license=await fs.readFile(path.join(dir,'LICENSE'),'utf8');
  await fs.writeFile(path.join(licenseTarget,name.replaceAll('/','-')+'.txt'),`${name} ${metadata.version}\n${metadata.license}\n\n${license}`);
}
const sharp=(await import('sharp')).default;
const png=await sharp(path.join(project,'public/favicon.svg')).resize(256,256).png().toBuffer();
await fs.writeFile(path.join(target,'icon.png'),png);
// ICO containing a standard 256-pixel PNG image.
const header=Buffer.alloc(22);header.writeUInt16LE(1,2);header.writeUInt16LE(1,4);header.writeUInt16LE(1,10);header.writeUInt16LE(32,12);header.writeUInt32LE(png.length,14);header.writeUInt32LE(22,18);
await fs.writeFile(path.join(project,'desktop/icon.ico'),Buffer.concat([header,png]));
console.log('Desktop prepared with bundled offline model.');
