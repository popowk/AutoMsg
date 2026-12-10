'use strict';
const {app,Tray,Menu,nativeImage,shell,dialog,safeStorage}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {createServer,addresses}=require('./server.cjs');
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
    {type:'separator'},{label:'AutoMsg '+app.getVersion(),enabled:false},
    {label:'更新：'+update.state,enabled:false},
    {label:'检查更新',enabled:!!updater&&!busy,click:check},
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
async function check(){
  if(!updater||busy)return;
  busy=true;status('检查中');
  try{await updater.checkForUpdates();}
  catch{status('检查失败');}
  finally{busy=false;menu();}
}
function setupUpdates(){
  if(!signedUpdateAvailable()){status(app.isPackaged?'未启用（缺少正式签名）':'开发模式');return;}
  updater=require('electron-updater').autoUpdater;
  updater.autoDownload=true;
  updater.autoInstallOnAppQuit=false;
  updater.allowPrerelease=false;
  updater.allowDowngrade=false;
  updater.on('update-available',i=>status('下载中',{version:i.version}));
  updater.on('update-not-available',()=>status('已是最新版'));
  updater.on('download-progress',p=>status('下载 '+Math.floor(p.percent)+'%'));
  updater.on('error',()=>status('更新失败，保留当前版本'));
  updater.on('update-downloaded',i=>{
    status('准备安装',{version:i.version});
    setTimeout(()=>{if(!quitting)updater.quitAndInstall(true,true);},1500);
  });
  check();
  timer=setInterval(check,30*60*1000);
}
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',open);
  app.on('window-all-closed',()=>{});
  app.on('before-quit',()=>{quitting=true;clearInterval(timer);stopEvents?.();server?.close();tray?.destroy();tray=null;});
  app.whenReady().then(async()=>{
    if(process.platform==='darwin')app.dock?.hide();
    tray=new Tray(icon());
    tray.setToolTip('AutoMsg');
    tray.on('double-click',open);
    menu();
    try{
      const service=createServer({dataDir:app.getPath('userData'),port,version:app.getVersion(),getUpdate:()=>update,requestUpdate:check,vault:{available:()=>safeStorage.isEncryptionAvailable(),encrypt:value=>safeStorage.encryptString(value),decrypt:bytes=>safeStorage.decryptString(bytes)}});
      server=service.server;stopEvents=service.stopEvents;
      port=await service.listen();
      menu();setupUpdates();
      // Remain in the tray; open the browser only on explicit user interaction.
    }catch(e){dialog.showErrorBox('AutoMsg 无法启动','无法启动本地管理服务，请检查 8765 端口或配置文件。');app.quit();}
  });
}
