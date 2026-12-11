'use strict';
// Experimental standalone host. Never use an Electron profile or its credential store.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createServer}=require('../src/server.cjs');
const {nativeLoader}=require('../src/engine-loader.cjs');
const {createTransport}=require('../src/proxy-transport.cjs');
function keyVault(key){
 if(!Buffer.isBuffer(key)||key.length!==32)throw Error('需要 32 字节加密密钥');
 return {available:()=>true,encrypt(value){
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([c.update(value,'utf8'),c.final()]);
  return Buffer.concat([Buffer.from([1]),iv,c.getAuthTag(),data]);
 },decrypt(bytes){
  if(bytes.length<29||bytes[0]!==1)throw Error('Lite 凭据格式无效');
  const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(1,13));
  d.setAuthTag(bytes.subarray(13,29));
  return Buffer.concat([d.update(bytes.subarray(29)),d.final()]).toString('utf8');
 }};
}
function readKey(file,root){
 const relative=path.relative(fs.realpathSync(root),fs.realpathSync(file));
 if(relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw Error('密钥必须单独存放在数据目录之外');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size!==32||(process.platform!=='win32'&&(st.mode&0o077)!==0))throw Error('密钥须为独立的 32 字节私有文件（0600）');
  return fs.readFileSync(fd);
 }finally{fs.closeSync(fd);}
}
function claim(root){
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 const marker=path.join(root,'.automsg-lite-v1'),lock=path.join(root,'.running');
 if(!fs.existsSync(marker)){
  if(fs.readdirSync(root).length)throw Error('Lite 必须使用独立空目录，不允许直接打开现有数据');
  try{fs.writeFileSync(marker,'AutoMsg Lite\n',{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
 }
 if(fs.lstatSync(marker).isSymbolicLink()||fs.readFileSync(marker,'utf8')!=='AutoMsg Lite\n')throw Error('Lite 数据目录标记无效');
 try{fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}catch(e){if(e.code==='EEXIST')throw Error('数据目录已锁定，请确认原进程退出后再清理锁文件');throw e;}
 let released=false;
 return ()=>{if(!released){released=true;fs.unlinkSync(lock);}};
}
async function start({root,keyFile,key:providedKey,port=8765}){
 if(Boolean(keyFile)===Boolean(providedKey))throw Error('必须提供一种密钥来源');
 if(!Number.isInteger(port)||port<0||port>65535)throw Error('无效端口');
 const release=claim(root);let service,key;
 try{
  key=providedKey?Buffer.from(providedKey):readKey(keyFile,root);
  if(key.length!==32)throw Error('需要 32 字节加密密钥');
  await nativeLoader();
  service=createServer({dataDir:root,port,bindHost:'127.0.0.1',version:require('../package.json').version,vault:keyVault(key),nativeLoader,transportFactory:createTransport,defaultChannel:'preview'});
  service.health();
  const actual=await service.listen();
  let closing;
  return {url:'http://127.0.0.1:'+actual,service,close:()=>closing||=(async()=>{
   service.stopEvents();while(!service.canRestart())await new Promise(r=>setTimeout(r,100));
   await new Promise((resolve,reject)=>service.server.close(e=>e?reject(e):resolve()));key.fill(0);release();
  })()};
 }catch(e){if(service){service.stopEvents();await new Promise(r=>service.server.close(()=>r()));}key?.fill(0);release();throw e;}
}
async function selfTest(){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-test-')),root=path.join(temp,'data'),keyFile=path.join(temp,'key');let host;
 try{
  fs.writeFileSync(keyFile,crypto.randomBytes(32),{mode:0o600});
  host=await start({root,keyFile,port:0});
  const res=await fetch(host.url+'/api/auth',{signal:AbortSignal.timeout(5000)});
  if(!res.ok||typeof (await res.json()).configured!=='boolean')throw Error('Lite health check failed');
  console.log('AutoMsg standalone Node self-test passed');
 }finally{try{await host?.close();}finally{fs.rmSync(temp,{recursive:true,force:true});}}
}
async function main(){
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--self-test')return selfTest();
 const opts={};for(let i=0;i<args.length;i++){const name=args[i];if(!['--data-dir','--key-file','--key-stdin','--port'].includes(name)||opts[name]!==undefined)throw Error('无效参数');if(name==='--key-stdin'){opts[name]=true;continue;}if(i+1===args.length||args[i+1].startsWith('--'))throw Error('缺少参数值');opts[name]=args[++i];}
 if(!opts['--data-dir']||Boolean(opts['--key-file'])===Boolean(opts['--key-stdin']))throw Error('必须指定独立数据目录及一种密钥来源');
 let key,host;
 try{if(opts['--key-stdin'])key=fs.readFileSync(0);host=await start({root:path.resolve(opts['--data-dir']),keyFile:opts['--key-file']?path.resolve(opts['--key-file']):undefined,key,port:opts['--port']===undefined?8765:Number(opts['--port'])});}finally{key?.fill(0);}
 console.log('AutoMsg Lite: '+host.url);
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{void host.close().catch(e=>{console.error(e.message);process.exitCode=1;});});
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={keyVault,claim,start};
