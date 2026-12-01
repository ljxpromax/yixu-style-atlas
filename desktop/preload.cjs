const {contextBridge,ipcRenderer}=require('electron');
const versionPrefix='--yixu-version=';
contextBridge.exposeInMainWorld('yixuDesktop',Object.freeze({
  version:process.argv.find(arg=>arg.startsWith(versionPrefix))?.slice(versionPrefix.length)??'',offlineModels:true,
  ...(process.argv.includes('--yixu-self-test')?{reportSelfTest:result=>ipcRenderer.send('self-test-result',result)}:{})
}));
