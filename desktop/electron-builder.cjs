module.exports={
  appId:'studio.yixu.styleatlas',productName:'衣序',
  directories:{app:'.desktop-build/app',output:'releases'},
  files:['**/*','!**/node_modules/**'],asar:true,
  // Renderer dependencies are bundled by Vite; never collect the web app's node_modules.
  beforeBuild:async()=>false,
  electronVersion:'45.2.1',
  electronDist:require('node:path').resolve(__dirname,'../node_modules/electron/dist'),
  win:{target:[{target:'portable',arch:['x64']}],icon:'desktop/icon.ico',executableName:'YiXu',signAndEditExecutable:false},
  portable:{artifactName:'YiXu-${version}-Windows-x64.exe'},
  publish:null
};
