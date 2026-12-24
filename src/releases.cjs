'use strict';
const repo='popowk/AutoMsg';
function parse(s){const m=/^v?(\d+)\.(\d+)\.(\d+)(-preview)?$/.exec(String(s));return m?{parts:m.slice(1,4).map(Number),preview:!!m[4]}:null;}
function cmp(a,b){for(let i=0;i<3;i++)if(a.parts[i]!==b.parts[i])return a.parts[i]-b.parts[i];return Number(b.preview)-Number(a.preview);}
function selectRelease(rows,current,channel,platform,arch=process.arch,target='lite'){
 const installed=parse(current);if(!installed||!Array.isArray(rows)||!['stable','preview'].includes(channel))throw Error('版本信息无效');
 const suffix=target==='lite'?(platform==='darwin'&&arch==='arm64'?'mac-arm64.zip':platform==='linux'&&arch==='arm64'?'linux-arm64.tar.gz':''):'';
 if(!suffix)return {state:'unsupported'};
 const list=[];
 for(const r of rows){
  const v=parse(r.tag_name);if(!v||r.draft||Boolean(r.prerelease)!==v.preview||(channel==='stable'&&v.preview))continue;
  const version=v.parts.join('.');
  const name='AutoMsg-Lite-'+version+'-'+suffix;
  if(!Array.isArray(r.assets)||!r.assets.some(a=>a.name===name&&a.state==='uploaded'&&a.size>0))continue;
  list.push({v,version,tag:r.tag_name,name});
 }
 list.sort((a,b)=>cmp(b.v,a.v));
 const latest=list[0];if(!latest)return {state:'no_release'};
 return {state:cmp(latest.v,installed)>0?'available':'current',version:latest.version,preview:latest.v.preview,asset:latest.name,url:'https://github.com/'+repo+'/releases/tag/'+latest.tag};
}
function createReleaseReader(fetchImpl=globalThis.fetch){
 let pending=null;
 async function read(){
  const r=await fetchImpl('https://api.github.com/repos/'+repo+'/releases?per_page=20',{headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(10000),redirect:'error'});
  const limit=2*1024*1024;
  if(!r.ok||!r.body||Number(r.headers?.get('content-length'))>limit){
   try{await r.body?.cancel?.();}catch{}
   const error=Error(!r.ok?'Release HTTP '+r.status:!r.body?'Release response missing':'Release too large');if(!r.ok)error.status=r.status;throw error;
  }
  const chunks=[];let size=0;
  for await(const chunk of r.body){size+=chunk.length;if(size>limit)throw Error('Release too large');chunks.push(Buffer.from(chunk));}
  const rows=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
  if(!Array.isArray(rows))throw Error('Invalid release list');
  return rows;
 }
 return ()=>pending||=(Promise.resolve().then(read).finally(()=>{pending=null;}));
}
async function checkRelease(current,channel,platform=process.platform,fetchImpl=globalThis.fetch,arch=process.arch,target='lite',readRows=createReleaseReader(fetchImpl)){
 try{
  return selectRelease(await readRows(),current,channel,platform,arch,target);
 }catch(e){return {state:'error',...(e.status?{status:e.status}:{})};}
}
module.exports={selectRelease,checkRelease,createReleaseReader};
