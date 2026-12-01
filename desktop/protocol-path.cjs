const path=require('node:path');
function isAppUrl(value){try{const u=new URL(value);return u.protocol==='yixu:'&&u.hostname==='app'&&!u.username&&!u.password&&!u.port;}catch{return false;}}
function resolveAsset(root,value){
  if(!isAppUrl(value))return null;
  let pathname;try{pathname=decodeURIComponent(new URL(value).pathname);}catch{return null;}
  if(pathname.includes('\\')||pathname.includes('\0')||pathname.split('/').some(x=>x==='..'||x==='.')||pathname.includes(':'))return null;
  const file=path.resolve(root,pathname==='/'?'index.html':'.'+pathname);
  const relative=path.relative(root,file);
  return relative.startsWith('..')||path.isAbsolute(relative)?null:file;
}
module.exports={isAppUrl,resolveAsset};
