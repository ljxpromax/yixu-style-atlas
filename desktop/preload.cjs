const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('yixuDesktop',Object.freeze({
  version:'0.3.0',offlineModels:true,
  ...(process.argv.includes('--yixu-self-test')?{reportSelfTest:result=>ipcRenderer.send('self-test-result',result)}:{})
}));
