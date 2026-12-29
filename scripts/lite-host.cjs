'use strict';
// Linux service host. Keep the vault key outside the data directory.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createServer}=require('../src/server.cjs');
const {nativeLoader}=require('../src/engine-loader.cjs');
const {createTransport}=require('../src/proxy-transport.cjs');
const {createXrayRuntime}=require('../src/xray-runtime.cjs');
const {createHot}=require('../src/hot-update.cjs');
const {createReleaseReader}=require('../src/releases.cjs');
const installed=require('../package.json').version;
function requireNode26(version=process.versions.node){if(!/^26\.\d+\.\d+(?:[-+].*)?$/.test(String(version)))throw Error('AutoMsg 仅支持 Node.js 26.x，请安装 Node.js 26 后重试');}
const {keyVault}=require('../src/vault.cjs');
function readKey(file,root){
 const relative=path.relative(fs.realpathSync(root),fs.realpathSync(file));
 if(relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw Error('密钥必须单独存放在数据目录之外');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size!==32||((st.mode&0o077)!==0))throw Error('密钥须为独立的 32 字节私有文件（0600）');
  return fs.readFileSync(fd);
 }finally{fs.closeSync(fd);}
}
function claim(root){
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 const marker=path.join(root,'.automsg-lite-v1');
 if(!fs.existsSync(marker)){
  if(fs.readdirSync(root).length)throw Error('AutoMsg 必须使用独立空目录，不允许直接打开现有数据');
  try{fs.writeFileSync(marker,'AutoMsg Lite\n',{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
 }
 if(fs.lstatSync(marker).isSymbolicLink()||fs.readFileSync(marker,'utf8')!=='AutoMsg Lite\n')throw Error('AutoMsg 数据目录标记无效');
 // SQLite releases the exclusive OS lock even after an abrupt VM reboot.
 const db=new (require('node:sqlite').DatabaseSync)(path.join(root,'.instance.sqlite'));
 try{db.exec('BEGIN EXCLUSIVE');}catch(e){db.close();if(e.errcode===5)throw Error('数据目录已锁定');throw e;}
 return ()=>{if(db.isOpen)db.close();};
}
async function start({root,keyFile,key:providedKey,port=8765,vps=false,trust,fetchImpl,onRestart=()=>{},loadNative=nativeLoader}){
 requireNode26();
 if(Boolean(keyFile)===Boolean(providedKey))throw Error('必须提供一种密钥来源');
 if(!Number.isInteger(port)||port<0||port>65535)throw Error('无效端口');
 if(trust&&trust.target!=='lite')throw Error('无效 AutoMsg 更新配置');
 const readReleaseRows=createReleaseReader(fetchImpl);
 const release=claim(root),xrayRuntime=createXrayRuntime(path.join(root,'proxy-runtime'),{fetchImpl,getProxy:()=>service?.getProxy?.()||''});let service,key,hot,boot,closing,timer,restartTimer,autoTimer,staged,busy=false,stopped=false,updatesStarted=false;
 let update={state:trust?'初始化':'开发模式'};
 let recheckTimer=null;
 const cancelTimers=()=>{clearInterval(timer);clearInterval(restartTimer);clearTimeout(autoTimer);clearTimeout(recheckTimer);recheckTimer=null;restartTimer=null;autoTimer=null;};
 const close=()=>closing||=(async()=>{
  stopped=true;cancelTimers();
  service.setDraining(true);
  while(busy||!service.canRestart(true))await new Promise(r=>setTimeout(r,100));
  const closed=new Promise((resolve,reject)=>service.server.close(e=>e?reject(e):resolve()));
  service.stopEvents();await closed;key.fill(0);release();
 })();
 function queueAutomatic(delay=30000){
  clearTimeout(autoTimer);autoTimer=null;
  if(!updatesStarted||stopped||!staged||staged.manualOnly||restartTimer)return;
  autoTimer=setTimeout(()=>{
   autoTimer=null;
   if(stopped||!staged||staged.manualOnly||restartTimer)return;
   if(!busy&&service.canAutoRestart?.()){
    const result=apply(staged.version);
    if(result.ok)return;
   }
   queueAutomatic();
  },delay);autoTimer.unref?.();
 }
 async function retryUpdate(v){
  if(!v||!update.canRetry||v!==update.version||busy||restartTimer||stopped)return {ok:false,error:'回退版本已变化，请重新检查'};
  const checked=await check(v);
  return checked.canApply&&checked.version===v?{ok:true}:{ok:false,error:checked.state};
 }
 async function check(retry=''){
  if(!hot||stopped||busy||restartTimer)return update;
  busy=true;const channel=service.getChannel(),proxy=service.getProxy();let recheck=false;update={state:'检查中'};
  try{
   const result=await hot.check(boot.version,channel,proxy,retry);
   if(stopped)return update;
   if(channel!==service.getChannel()||proxy!==service.getProxy()){
    recheck=true;
    if(result.state==='staged'&&result.channel==='preview'&&service.getChannel()==='stable')hot.cancelPending();
    staged=null;update={state:'更新设置已变更，重新检查'};return update;
   }
   if(result.state==='staged'){
    staged=result;
    update={state:result.manualOnly?'重试包已校验，等待手动确认':service.autoUpdate?.()?'热更新已下载，等待确认或空闲安装':'热更新已下载，等待确认',version:result.version,canApply:true};
   }else if(result.state==='rollback'){
    staged=null;update={state:'更新失败，已回退，自动重试已暂停',version:result.version,canRetry:true};
   }else{staged=null;update={state:result.state==='current'?'已是最新版':result.state==='full_required'?'新版本需要完整 AutoMsg 安装包':result.state==='newer_failed'?'新版下载失败，请重新检查':'热更新不可用',version:result.version,cachedVersion:result.cachedVersion,channel:result.releaseChannel||channel,fullRequired:result.state==='full_required',retryRequired:result.state==='newer_failed'};}
  }catch{if(!stopped)update=retry?{state:'重试失败，请检查网络或重新检查版本',version:retry,canRetry:true}:{state:'更新失败，保留当前版本'};}
  finally{busy=false;queueAutomatic(staged?2000:30000);if(recheck&&!stopped){clearTimeout(recheckTimer);recheckTimer=setTimeout(()=>{recheckTimer=null;void check();},0);recheckTimer.unref?.();}}
  return update;
 }
 function apply(v){
  if(!hot||stopped||busy||restartTimer||!staged||staged.version!==v)return {ok:false,error:'没有可确认的热更新'};
  if(staged.channel==='preview'&&service.getChannel()==='stable'){hot.cancelPending();staged=null;update={state:'已切换正式版渠道'};return {ok:false,error:'更新渠道已变更'};}
  clearTimeout(autoTimer);autoTimer=null;
  service.setDraining(true);
  update={state:'正在安装更新',version:v,applying:true};
  const deadline=Date.now()+20000;
  const retry=()=>{clearInterval(restartTimer);restartTimer=null;service.setDraining(false);update={state:'仍有消息或请求处理中，请稍后重试',version:v,canApply:true};queueAutomatic();};
  restartTimer=setInterval(()=>{
   if(stopped)return;
   if(Date.now()>=deadline){retry();return;}
   if(!service.canRestart(true))return;
   try{
    if(!hot.approvePending(v,service.getChannel())){retry();return;}
    clearInterval(restartTimer);restartTimer=null;
    void close().then(()=>onRestart()).catch(()=>{update={state:'重启失败'};});
   }catch{retry();}
  },100);
  return {ok:true,version:v};
 }
 try{
  key=providedKey?Buffer.from(providedKey):readKey(keyFile,root);
  if(key.length!==32)throw Error('需要 32 字节加密密钥');
  // Load the engine on demand during ordinary startup. Package self-test and
  // trial boot still verify the engine before accepting an updated runtime.
  if(trust)hot=createHot({root:path.join(root,'hot-runtime'),trust,installed,fetchImpl,manual:true,readRows:readReleaseRows});
  for(;;){
   boot=hot?.boot()||{version:installed,dir:null,trial:false};
   let phase='加载 WhatsApp 引擎';
   try{
    if(boot.trial)await loadNative();
    phase='加载服务模块';
    const create=boot.dir?require(path.join(boot.dir,'server.cjs')).createServer:createServer;
    phase='读取配置与数据';
    service=create({dataDir:root,port,vps,bindHost:'127.0.0.1',version:boot.version,vault:keyVault(key),nativeLoader:loadNative,transportFactory:value=>createTransport(value,{xrayRuntime}),defaultChannel:'preview',updateTarget:'lite',readReleaseRows,getUpdate:()=>({...update,failures:hot?.failures()||[]}),retryUpdate,requestUpdate:check,applyUpdate:apply});
    phase='账号、规则和数据库自检';
    service.health();
    phase='监听本机端口';
    const actual=await service.listen();
    const url='http://127.0.0.1:'+actual;
    phase='本机服务健康检查';
    const health=await fetch(url+'/api/auth',{signal:AbortSignal.timeout(5000)});
    if(!health.ok||typeof (await health.json()).configured!=='boolean')throw Error('Lite health check failed');
    phase='保存激活状态';
    hot?.healthy();
    return {url,service,version:boot.version,close,check,apply,startUpdates:()=>{if(hot&&!timer&&!stopped){updatesStarted=true;void check();timer=setInterval(check,15*60*1000);queueAutomatic();}}};
   }catch(e){
    if(service){service.stopEvents();await new Promise(r=>service.server.close(()=>r()));service=null;}
    if(!boot.dir||!hot.rejectBoot(boot.version,phase,e))throw e;
    update={state:'已回退失败的热更新'};
   }
  }
 }catch(e){cancelTimers();key?.fill(0);release();throw e;}
}
async function selfTest(){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-test-')),root=path.join(temp,'data'),keyFile=path.join(temp,'key');let host;
 try{
  fs.writeFileSync(keyFile,crypto.randomBytes(32),{mode:0o600});
  const engine=await nativeLoader();
  // Exercise the actual packaged QR encoder and proxy dependencies without
  // contacting WhatsApp or any external proxy during a build.
  if(!engine.useMultiFileAuthState||!(engine.default||engine.makeWASocket)||!engine.downloadMediaMessage)throw Error('Lite native engine self-test failed');
  const qr=await engine.qr('AutoMsg Lite self-test');
  if(!Buffer.isBuffer(qr)||qr.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Lite QR self-test failed');
  for(const url of ['http://127.0.0.1:7890/','socks5://127.0.0.1:1080']){
   const transport=await createTransport(url);try{if(!transport.agent||!transport.dispatcher||transport.closed)throw Error('Lite proxy self-test failed');}finally{transport.close();}
  }
  host=await start({root,keyFile,port:0});
  const res=await fetch(host.url+'/api/auth',{signal:AbortSignal.timeout(5000)});
  if(!res.ok||typeof (await res.json()).configured!=='boolean')throw Error('Lite health check failed');
  console.log('AutoMsg standalone Node self-test passed');
 }finally{try{await host?.close();}finally{fs.rmSync(temp,{recursive:true,force:true});}}
}
async function main(){
 requireNode26();
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--self-test')return selfTest();
 const opts={};
 for(let i=0;i<args.length;i++){
  const name=args[i];
  if(!['--data-dir','--key-file','--port','--vps','--managed'].includes(name)||opts[name]!==undefined)throw Error('无效参数');
  if(name==='--vps'||name==='--managed'){opts[name]=true;continue;}
  if(i+1===args.length||args[i+1].startsWith('--'))throw Error('缺少参数值');
  opts[name]=args[++i];
 }
 const root=opts['--data-dir'],keyFile=opts['--key-file'],vps=!!opts['--vps'];
 if(!root||!keyFile)throw Error('必须指定独立数据目录及密钥文件');
 if(vps&&(opts['--port']!=='8765'||!fs.existsSync(path.join(root,'.automsg-lite-v1'))||!fs.existsSync(path.join(root,'settings.json'))))throw Error('请先初始化或启用 VPS 实例，固定端口为 8765');
 const trust=opts['--managed']?JSON.parse(fs.readFileSync(path.join(__dirname,'../src/lite-hot-abi.json'),'utf8')):undefined;
 let quitting=false;
 const host=await start({vps,root:path.resolve(root),keyFile:path.resolve(keyFile),port:Number(opts['--port']??8765),trust,onRestart:()=>process.exit(quitting?0:75)});
 const quit=()=>{quitting=true;void host.close().then(()=>process.exit(0)).catch(()=>{process.exitCode=1;});};
 console.log('AutoMsg Lite: '+host.url);
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,quit);
 host.startUpdates();
}
if(require.main===module)main().catch(e=>{console.error(e.code==='EADDRINUSE'?'固定端口 8765 已被占用，请检查是否重复启动 AutoMsg':e.message);process.exitCode=1;});
module.exports={keyVault,claim,start,requireNode26};
