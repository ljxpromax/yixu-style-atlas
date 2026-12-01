import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const executable=process.argv[2]?path.resolve(process.argv[2]):path.join(root,'node_modules/electron/dist/electron.exe');
const output=path.join(root,'work',`desktop-check-${Date.now()}.json`);
await fs.mkdir(path.dirname(output),{recursive:true});
const env={...process.env,YIXU_TEST_OUTPUT:output};delete env.ELECTRON_RUN_AS_NODE;
const args=process.argv[2]?['--yixu-self-test']:[path.join(root,'.desktop-build/app'),'--yixu-self-test'];
const child=spawn(executable,args,{cwd:root,env,windowsHide:true,stdio:'inherit'});
const timeout=setTimeout(()=>child.kill(),210000);
try{
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
  const result=JSON.parse(await fs.readFile(output,'utf8'));
  console.log(JSON.stringify({executable,exitCode:code,...result},null,2));
  if(code!==0||result.ok!==true)process.exitCode=1;
}finally{clearTimeout(timeout);}
