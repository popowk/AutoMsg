'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {MAX}=require('./inbound-media.cjs');
// Account-local cache, never a public static directory. Store metadata and
// bytes atomically in a single file; identifiers never become paths.
function createChatCache(root,{limit=1024*1024*1024,now=Date.now}={}){
 if(!root)return {get:()=>null,has:()=>false,put:()=>false};
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 const file=(kind,id)=>path.join(root,crypto.createHash('sha256').update(kind+'\0'+id).digest('hex')+'.cache');
 // Existence checks for prefetch should not load multi-megabyte media.
 function has(kind,id){
  let fd;
  try{const name=file(kind,id),stat=fs.statSync(name);
   if(!stat.isFile()||stat.size>MAX+2048||stat.size<5||kind==='avatar'&&now()-stat.mtimeMs>7*86400000)return false;
   fd=fs.openSync(name,'r');const head=Buffer.alloc(4);
   if(fs.readSync(fd,head,0,4,0)!==4)return false;
   const len=head.readUInt32BE(0);if(len<2||len>2044||len+4>=stat.size)return false;
   const bytes=Buffer.alloc(len);if(fs.readSync(fd,bytes,0,len,4)!==len)return false;
   const meta=JSON.parse(bytes.toString('utf8'));return meta.kind===kind&&typeof meta.mime==='string'&&typeof meta.name==='string';
  }catch{return false;}finally{if(fd!==undefined)try{fs.closeSync(fd);}catch{}}
 }
 function get(kind,id){
  try{
   const name=file(kind,id),stat=fs.statSync(name);
   if(stat.size>MAX+2048||stat.size<5)return null;
   if(kind==='avatar'&&now()-stat.mtimeMs>7*86400000)return null;
   const bytes=fs.readFileSync(name),len=bytes.readUInt32BE(0);
   if(len<2||len>2044||len+4>=bytes.length)return null;
   const meta=JSON.parse(bytes.subarray(4,len+4).toString('utf8'));
   if(typeof meta.mime!=='string'||typeof meta.name!=='string'||meta.kind!==kind)return null;
   return {mime:meta.mime,name:meta.name,data:bytes.subarray(len+4)};
  }catch{return null;}
 }
 let estimatedBytes=null,writes=0;
 function prune(){
  const files=[];let total=0;
  for(const name of fs.readdirSync(root)){
   // Only our exact atomic-write temporary names are eligible for cleanup.
   // A recent temp may belong to a writer, so leave it alone.
   if(/^[a-f0-9]{64}\.cache\.[a-f0-9]{12}\.tmp$/.test(name)){try{const p=path.join(root,name),s=fs.lstatSync(p);if(s.isFile()&&now()-s.mtimeMs>3600000)fs.unlinkSync(p);}catch{}continue;}
   if(!/^[a-f0-9]{64}\.cache$/.test(name))continue;
   try{const p=path.join(root,name),s=fs.lstatSync(p);if(!s.isFile())continue;files.push({p,size:s.size,time:s.mtimeMs});total+=s.size;}catch{}
  }
  if(total>limit){files.sort((a,b)=>a.time-b.time);for(const item of files){if(total<=limit)break;try{fs.unlinkSync(item.p);total-=item.size;}catch{}}}
  estimatedBytes=total;writes=0;
 }
 function put(kind,id,asset){
  if(!Buffer.isBuffer(asset?.data)||!asset.data.length||asset.data.length>MAX)return false;
  const meta=Buffer.from(JSON.stringify({kind,mime:String(asset.mime||'application/octet-stream').slice(0,100),name:String(asset.name||'attachment').slice(0,120)}));
  const head=Buffer.alloc(4);head.writeUInt32BE(meta.length);
  const size=head.length+meta.length+asset.data.length;if(size>limit||meta.length>2044)return false;
  const target=file(kind,id),temp=target+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  try{
   // A service is the sole cache writer for its account. Reconcile on
   // first use, periodically and before pruning; avoid a directory walk
   // for each small attachment while retaining the existing size limit.
   if(estimatedBytes===null)prune();
   let oldSize=0;try{oldSize=fs.statSync(target).size;}catch{}
   // Write the existing buffers directly, avoiding a second full-size media allocation.
   const fd=fs.openSync(temp,'wx',0o600);try{fs.writeFileSync(fd,head);fs.writeFileSync(fd,meta);fs.writeFileSync(fd,asset.data);}finally{fs.closeSync(fd);}
   fs.renameSync(temp,target);
   estimatedBytes=Math.max(0,estimatedBytes-oldSize)+size;
   if(++writes>=64||estimatedBytes>limit)prune();
   return true;
  }
  catch{estimatedBytes=null;try{fs.unlinkSync(temp);}catch{}return false;}
 }
 return {get,has,put};
}
const inlineTypes=new Set(['image/jpeg','image/png','image/webp','video/mp4','audio/ogg','audio/mpeg','audio/mp4','audio/aac','audio/amr','audio/wav','audio/x-wav','audio/webm']);
function mediaRange(header,size){
 if(!header)return null;
 const m=/^bytes=(\d*)-(\d*)$/.exec(header);
 if(!m||(!m[1]&&!m[2])||!size)return false;
 const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2])),end=m[1]?(m[2]?Math.min(size-1,Number(m[2])):size-1):size-1;
 return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&start<=end&&end<size?{start,end}:false;
}
module.exports={createChatCache,inlineTypes,mediaRange};
