const {app,BrowserWindow,Menu,protocol,net,session,shell,dialog,ipcMain}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {resolveAsset,isAppUrl}=require('./protocol-path.cjs');
const selfTest=process.argv.includes('--yixu-self-test');
if(selfTest) app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'yixu-desktop-self-test-')));
else app.setPath('userData',path.join(app.getPath('appData'),'YiXu-StyleAtlas'));
app.setName('衣序');
protocol.registerSchemesAsPrivileged([{scheme:'yixu',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
const CSP="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'";
const externalAllowed=new Set(['huggingface.co','github.com']);
let win;
function external(url){try {const u=new URL(url);if(u.protocol==='https:'&&externalAllowed.has(u.hostname)&&!u.username&&!u.password)void shell.openExternal(u.toString());}catch{}}
if(!selfTest&&!app.requestSingleInstanceLock()){app.quit();}else{
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus();}});
app.whenReady().then(async()=>{
  const renderer=path.join(__dirname,'renderer');
  protocol.handle('yixu',async request=>{
    if(!isAppUrl(request.url))return new Response('Forbidden',{status:403});
    const url=new URL(request.url);
    if(url.pathname==='/api/try-on')return Response.json(request.method==='GET'?{configured:false,providerLabel:'换装服务',maxFileBytes:5242880,message:'桌面版尚未连接换装模型。'}:{error:'换装模型尚未连接。',code:'MODEL_NOT_CONFIGURED'},{status:request.method==='GET'?200:503});
    if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Method not allowed',{status:405});
    const file=resolveAsset(renderer,request.url);
    if(!file||!fs.existsSync(file)||!fs.statSync(file).isFile())return new Response('Not found',{status:404});
    const response=await net.fetch(pathToFileURL(file).toString());
    const headers=new Headers(response.headers);headers.set('Content-Security-Policy',CSP);headers.set('X-Content-Type-Options','nosniff');
    if(file.endsWith('.wasm'))headers.set('Content-Type','application/wasm');
    if(file.endsWith('.mjs'))headers.set('Content-Type','text/javascript');
    return new Response(request.method==='HEAD'?null:response.body,{status:response.status,headers});
  });
  session.defaultSession.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  // All application/model resources are packaged. No renderer network calls are needed.
  session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/i.test(details.url)}));
  const rendererArguments=[`--yixu-version=${app.getVersion()}`];
  if(selfTest) rendererArguments.push('--yixu-self-test');
  win=new BrowserWindow({width:1320,height:900,minWidth:900,minHeight:660,title:'衣序 · 个人风格工作室',backgroundColor:'#f7f6f1',show:!selfTest,icon:path.join(__dirname,'icon.png'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,additionalArguments:rendererArguments}});
  win.webContents.setWindowOpenHandler(({url})=>{external(url);return {action:'deny'};});
  win.webContents.on('will-navigate',(event,url)=>{if(!isAppUrl(url)){event.preventDefault();external(url);}});
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
  win.webContents.on('render-process-gone',()=>{if(!selfTest)dialog.showErrorBox('衣序需要重新打开','页面进程已停止。已保存的本地数据会保留，请重新启动软件。');});
  win.webContents.on('did-fail-load',(_e,code,message,_url,isMainFrame)=>{if(isMainFrame&&!selfTest)dialog.showErrorBox('打开失败',`页面未能加载：${message} (${code})`);});
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'衣序',submenu:[{label:'打开数据文件夹',click:()=>void shell.openPath(app.getPath('userData'))},{label:'关于衣序',click:()=>void dialog.showMessageBox(win,{type:'info',title:'衣序',message:`衣序 · Style Atlas ${app.getVersion()}`,detail:'Windows 桌面测试版\n视觉特征与 MLP 学习可离线运行。\n换装模型尚未连接。\n数据保存在此电脑，和网页版分开。'})},{type:'separator'},{role:'quit',label:'退出'}]},
    {label:'编辑',submenu:[{role:'undo',label:'撤销'},{role:'redo',label:'重做'},{type:'separator'},{role:'cut',label:'剪切'},{role:'copy',label:'复制'},{role:'paste',label:'粘贴'},{role:'selectAll',label:'全选'}]},
    {label:'查看',submenu:[{role:'reload',label:'重新加载'},{role:'resetZoom',label:'实际大小'},{role:'zoomIn',label:'放大'},{role:'zoomOut',label:'缩小'},{role:'togglefullscreen',label:'全屏'}]}
  ]));
  if(selfTest){
    const timeout=setTimeout(()=>{console.error('SELF_TEST_TIMEOUT');app.exit(2);},180000);
    ipcMain.once('self-test-result',(event,result)=>{if(event.sender!==win.webContents||!isAppUrl(event.senderFrame.url))return;clearTimeout(timeout);const output=process.env.YIXU_TEST_OUTPUT;if(output)fs.writeFileSync(output,JSON.stringify(result,null,2));console.log(JSON.stringify(result));app.exit(result?.ok?0:1);});
  }
  await win.loadURL('yixu://app/');
}).catch(error=>{console.error(error);if(!selfTest)dialog.showErrorBox('启动失败',String(error));app.exit(1);});
app.on('window-all-closed',()=>app.quit());
}
