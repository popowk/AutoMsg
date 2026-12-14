'use strict';
// Independent optional VLESS runtime. Download only a pinned, verified release,
// never use a binary found beside the system Node executable.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {promisify}=require('node:util'),exec=promisify(require('node:child_process').execFile);
const version='v26.10.31',MAX=64*1024*1024;
const targets={
 darwin:{name:'Xray-macos-arm64-v8a.zip',sha:'0a05dca3bd311b0bc5a89c7ce56350cab1e829e131e4b2bcd48eb304fac07e9a',binary:'xray',arch:'arm64'},
 win32:{name:'Xray-windows-64.zip',sha:'2e04a9995a6f2ad1b28c0bb25c708ecb2695e43a1c9c7889c4b6ac2b48cf7a6a',binary:'xray.exe',arch:'x64'}
};
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function downloadArchive(target,fetchImpl){
 const url='https://github.com/XTLS/Xray-core/releases/download/'+version+'/'+target.name;
 const res=await fetchImpl(url,{signal:AbortSignal.timeout(120000)});
 if(!res.ok||!res.body||Number(res.headers?.get('content-length'))>MAX){try{await res.body?.cancel?.();}catch{}throw Error('VLESS 内核下载失败');}
 const chunks=[];let size=0;
 for await(const chunk of res.body){size+=chunk.length;if(size>MAX)throw Error('VLESS 内核下载超出大小限制');chunks.push(Buffer.from(chunk));}
 const bytes=Buffer.concat(chunks,size);if(sha(bytes)!==target.sha)throw Error('VLESS 内核校验失败');return bytes;
}
function createXrayRuntime(root,{platform=process.platform,arch=process.arch,fetchImpl=globalThis.fetch,run=exec,target=targets[platform]}={}){
 let pending=null,verified=null;
 const dir=path.join(root,version+'-'+platform+'-'+arch);
 const binary=path.join(dir,target?.binary||'xray');
 function cached(){
  try{
   const st=fs.lstatSync(binary);if(!st.isFile()||st.isSymbolicLink()||st.size<=0||st.size>MAX)return false;
   if(verified&&verified.size===st.size&&verified.mtimeMs===st.mtimeMs)return true;
   const meta=JSON.parse(fs.readFileSync(path.join(dir,'verified.json'),'utf8'));
   if(meta.archive!==target.sha||meta.binary!==sha(fs.readFileSync(binary)))return false;
   verified={size:st.size,mtimeMs:st.mtimeMs};return true;
  }catch{return false;}
 }
 async function install(){
  if(!target||arch!==target.arch)throw Error('当前系统不支持 VLESS 内核');
  if(cached())return binary;
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  const temp=fs.mkdtempSync(path.join(root,'.download-'));
  try{
   const zip=path.join(temp,'core.zip'),unpack=path.join(temp,'unpack'),stage=path.join(temp,'ready');
   fs.writeFileSync(zip,await downloadArchive(target,fetchImpl),{mode:0o600});
   fs.mkdirSync(unpack);fs.mkdirSync(stage);
   if(platform==='darwin')await run('/usr/bin/ditto',['-x','-k',zip,unpack],{timeout:30000,windowsHide:true});
   else await run(path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe'),['-xf',zip,'-C',unpack],{timeout:30000,windowsHide:true});
   const source=path.join(unpack,target.binary),st=fs.lstatSync(source);
   if(!st.isFile()||st.isSymbolicLink()||st.size<=0||st.size>MAX)throw Error('VLESS 内核文件无效');
   const out=path.join(stage,target.binary);fs.copyFileSync(source,out);
   if(platform==='darwin')fs.chmodSync(out,0o700);
   const result=await run(out,['version'],{timeout:10000,windowsHide:true});
   if(!/Xray/i.test(String(result.stdout)))throw Error('VLESS 内核启动验证失败');
   for(const name of ['LICENSE','LICENSE.txt','README.md']){const p=path.join(unpack,name);if(fs.existsSync(p)&&fs.lstatSync(p).isFile())fs.copyFileSync(p,path.join(stage,'xray-'+name));}
   fs.writeFileSync(path.join(stage,'verified.json'),JSON.stringify({archive:target.sha,binary:sha(fs.readFileSync(out))}),{mode:0o600});
   if(cached())return binary;
   // The application profile is locked by the host; only one installer is active.
   if(fs.existsSync(dir))fs.rmSync(dir,{recursive:true,force:true});
   fs.renameSync(stage,dir);verified=null;
   if(!cached())throw Error('VLESS 内核缓存校验失败');
   return binary;
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
 }
 function ensure(){if(!pending)pending=install().finally(()=>{pending=null;});return pending;}
 return {ensure};
}
module.exports={version,targets,createXrayRuntime};
