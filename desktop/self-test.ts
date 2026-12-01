import {extractImageEmbedding} from '../app/lib/visual-encoder';
import {trainPreferenceModel,scorePreference} from '../app/lib/preference-mlp';
import {readLearning,writeLearning} from '../app/lib/learning-storage';
export async function runSelfTest(){
  const response=await fetch('/data/look-embeddings.json');
  if(!response.ok)throw new Error('Bundled embeddings unavailable');
  const data=await response.json() as {items:{id:string;image:string;embedding:number[]}[]};
  const image=await(await fetch(data.items[0].image)).blob();
  const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(image);});
  const embedding=await extractImageEmbedding(dataUrl);
  const cosine=embedding.reduce((sum,value,i)=>sum+value*data.items[0].embedding[i],0);
  if(embedding.length!==768||cosine<.98)throw new Error(`Offline model result mismatch: ${cosine}`);
  const features=Object.fromEntries(data.items.map(item=>[item.id,item.embedding]));
  const feedback=[{leftId:data.items[0].id,rightId:data.items[1].id,channel:'wear',choice:'left',createdAt:1},{leftId:data.items[2].id,rightId:data.items[3].id,channel:'wear',choice:'right',createdAt:2}];
  const trained=await trainPreferenceModel(features,feedback,'wear');
  if(!trained.model||scorePreference(trained.model,data.items[0].embedding)<=scorePreference(trained.model,data.items[1].embedding))throw new Error('MLP ranking did not learn');
  await writeLearning({version:1,modelRevision:'self-test',feedback,custom:[]});
  const saved=await readLearning() as {feedback:unknown[]};if(saved.feedback.length!==2)throw new Error('Persistence failed');
  const service=await(await fetch('/api/try-on')).json() as {configured:boolean};if(service.configured!==false)throw new Error('Unexpected try-on status');
  return {ok:true,embeddingDimensions:embedding.length,cosineWithPrecomputed:cosine,trainingPairs:trained.pairCount,trainingLoss:trained.metrics.finalLoss,persistence:true,tryOnUnconfigured:true,offline:true};
}
