'use strict';
const {app,Tray,Menu,nativeImage,shell,dialog,safeStorage}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {addresses}=require('./server.cjs');
const {createHot,compare}=require('./hot-update.cjs');
const {createTransport}=require('./proxy-transport.cjs');
let nativeModules;
async function nativeLoader(){if(!nativeModules)nativeModules=(async()=>{const entry=require.resolve('baileys').replace(/app\.asar([\\/])/,'app.asar.unpacked$1');const lib=await import(require('node:url').pathToFileURL(entry).href);const qr=require('qrcode');const logger=require('pino')({level:'silent'});return {...lib,logger,qr:value=>qr.toBuffer(value,{type:'png',width:360,margin:2})};})();try{return await nativeModules;}catch(e){nativeModules=null;throw e;}}
let hot=null,runtimeVersion=app.getVersion(),runtimeDir=null,trial=false,service=null,restartTimer=null;
let tray,server,port=8765,timer,stopEvents;
let updater=null, busy=false, update={state:'initializing'};
let quitting=false;
function icon() {
  const n=32,b=Buffer.alloc(n*n*4);
  for(let y=0;y<n;y++) for(let x=0;x<n;x++){
    const shape=(x>=4&&x<=27&&y>=5&&y<=23)||(y>=23&&y<=28&&x>=8&&x<=14&&x+y<=39);
    const hole=y>=11&&y<=17&&[10,11,12,15,16,17,20,21,22].includes(x);
    if(shape&&!hole){const i=(y*n+x)*4;b[i]=process.platform==='darwin'?0:125;b[i+1]=process.platform==='darwin'?0:160;b[i+2]=process.platform==='darwin'?0:30;b[i+3]=255;}
  }
  const img=nativeImage.createFromBitmap(b,{width:n,height:n,scaleFactor:2});
  if(process.platform==='darwin')img.setTemplateImage(true);
  return img;
}
function open(){if(server?.listening) shell.openExternal('http://127.0.0.1:'+port+'/');}
function menu(){
  if(!tray)return;
  const items=[{label:'打开管理后台',click:open,enabled:!!server?.listening},
    {label:'局域网访问',submenu:addresses().filter(x=>x!=='127.0.0.1').map(x=>({label:'http://'+x+':'+port,click:()=>shell.openExternal('http://'+x+':'+port)}))},
    {type:'separator'},{label:'AutoMsg '+runtimeVersion,enabled:false},
    {label:'更新：'+update.state,enabled:false},
    {label:'检查更新',enabled:!!(updater||hot)&&!busy,click:check},
    {type:'separator'},{label:'退出',click:()=>app.quit()}];
  tray.setContextMenu(Menu.buildFromTemplate(items));
}
function status(state,extra={}){update={state,...extra};menu();}
function signedUpdateAvailable(){
  if(!app.isPackaged)return false;
  if(process.platform==='darwin'){
    try{
      const bundle=path.resolve(process.resourcesPath,'../..');
      const result=require('node:child_process').spawnSync('/usr/bin/codesign',['-dvv',bundle],{encoding:'utf8'});
      return result.status===0 && /Authority=Developer ID Application:/.test(result.stderr||'');
    }catch{return false;}
  }
  if(process.platform==='win32'){
    try{
      const config=fs.readFileSync(path.join(process.resourcesPath,'app-update.yml'),'utf8');
      return /(?:^|\n)publisherName:\s*(?:\n\s*-\s*\S+|\[[^\]]+\]|\S+)/.test(config) && !/verifyUpdateCodeSignature:\s*false/.test(config);
    }catch{return false;}
  }
  return false;
}
function scheduleRestart(version,channel){
 if(restartTimer)return;
 status('热更新已下载，等待空闲',{version});
 const attempt=()=>{if(quitting)return;if(channel==='preview'&&service?.getChannel()==='stable'){clearInterval(restartTimer);restartTimer=null;hot.cancelPending();status('已切换正式版渠道');return;}if(!service?.canRestart())return;clearInterval(restartTimer);restartTimer=null;status('正在应用热更新',{version});app.relaunch();app.quit();};
 restartTimer=setInterval(attempt,2000);
}
async function check(){
 if(busy||quitting)return;busy=true;status('检查中');
 try{
  if(hot){
   const result=await hot.check(runtimeVersion,service?.getChannel()||'preview',service?.getProxy?.()||'');
   if(result.state==='staged'){scheduleRestart(result.version,result.channel);return;}
   if(result.state==='current'){status('已是最新版');return;}
   if(result.state==='full_required'&&(!updater||service?.getChannel()==='preview')){status('需要完整安装包',{version:result.version});return;}
  }
  if(updater)await updater.checkForUpdates();
  else status(app.isPackaged?'热更新暂不可用':'开发模式');
 }catch{status('更新失败，保留当前版本');}
 finally{busy=false;menu();}
}
function setupUpdates(){
 if(signedUpdateAvailable()){
  updater=require('electron-updater').autoUpdater;
  updater.autoDownload=false;
  updater.autoInstallOnAppQuit=false;
  updater.allowPrerelease=false;
  updater.allowDowngrade=false;
  updater.on('update-available',i=>{if(compare(i.version,runtimeVersion)<=0){status('已是最新版');return;}status('下载中',{version:i.version});void updater.downloadUpdate().catch(()=>status('更新失败，保留当前版本'));});
  updater.on('update-not-available',()=>status('已是最新版'));
  updater.on('download-progress',p=>status('下载 '+Math.floor(p.percent)+'%'));
  updater.on('error',()=>status('更新失败，保留当前版本'));
  updater.on('update-downloaded',i=>{
    status('准备安装',{version:i.version});
    if(restartTimer)return;restartTimer=setInterval(()=>{if(!quitting&&service?.canRestart()){clearInterval(restartTimer);restartTimer=null;updater.quitAndInstall(true,true);}},2000);
  });
  }
  check();
  timer=setInterval(check,15*60*1000);
}
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',open);
  app.on('window-all-closed',()=>{});
  app.on('before-quit',()=>{quitting=true;clearInterval(timer);clearInterval(restartTimer);stopEvents?.();server?.close();tray?.destroy();tray=null;});
  app.whenReady().then(async()=>{
    if(process.platform==='darwin')app.dock?.hide();
    tray=new Tray(icon());
    tray.setToolTip('AutoMsg');
    tray.on('double-click',open);
    menu();
    try{
      let trust=null;try{trust=JSON.parse(fs.readFileSync(path.join(__dirname,'hot-abi.json'),'utf8'));}catch{}
      if(app.isPackaged&&trust?.abi){hot=createHot({root:path.join(app.getPath('userData'),'hot-runtime'),trust,installed:app.getVersion()});const boot=hot.boot();runtimeVersion=boot.version;runtimeDir=boot.dir;trial=boot.trial;}
      const {createServer}=require(runtimeDir?path.join(runtimeDir,'server.cjs'):'./server.cjs');
      service=createServer({dataDir:app.getPath('userData'),port,version:runtimeVersion,getUpdate:()=>update,requestUpdate:check,nativeLoader,transportFactory:createTransport,defaultChannel:signedUpdateAvailable()?'stable':'preview',vault:{available:()=>safeStorage.isEncryptionAvailable(),encrypt:value=>safeStorage.encryptString(value),decrypt:bytes=>safeStorage.decryptString(bytes)}});
      server=service.server;stopEvents=service.stopEvents;
      if(trial){await nativeLoader();service.health();}
      port=await service.listen();
      const health=await fetch('http://127.0.0.1:'+port+'/api/auth',{signal:AbortSignal.timeout(5000)});if(!health.ok||typeof (await health.json()).configured!=='boolean')throw Error('Health check failed');
      hot?.healthy();trial=false;
      menu();setupUpdates();
      // Remain in the tray; open the browser only on explicit user interaction.
    }catch(e){if(trial){app.relaunch();app.quit();return;}dialog.showErrorBox('AutoMsg 无法启动','无法启动本地管理服务，请检查 8765 端口或配置文件。');app.quit();}
  });
}
