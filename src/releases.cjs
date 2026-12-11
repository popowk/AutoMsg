'use strict';
const repo='popowk/AutoMsg';
function parse(s){const m=/^v?(\d+)\.(\d+)\.(\d+)(-preview)?$/.exec(String(s));return m?{parts:m.slice(1,4).map(Number),preview:!!m[4]}:null;}
function cmp(a,b){for(let i=0;i<3;i++)if(a.parts[i]!==b.parts[i])return a.parts[i]-b.parts[i];return Number(b.preview)-Number(a.preview);}
function selectRelease(rows,current,channel,platform,arch=process.arch,target='electron'){
 const installed=parse(current);if(!installed||!Array.isArray(rows)||!['stable','preview'].includes(channel))throw Error('版本信息无效');
 const suffixes=target==='lite'?(platform==='darwin'&&arch==='arm64'?['mac-arm64.zip']:platform==='win32'&&arch==='x64'?['win-x64.zip']:[]):platform==='darwin'&&arch==='arm64'?['mac-arm64.dmg','mac-universal.dmg']:platform==='win32'&&arch==='x64'?['win-x64.exe']:[];
 if(!suffixes.length)return {state:'unsupported'};
 const list=[];
 for(const r of rows){
  const v=parse(r.tag_name);if(!v||r.draft||Boolean(r.prerelease)!==v.preview||(channel==='stable'&&v.preview))continue;
  const version=v.parts.join('.');
  const name=suffixes.map(s=>(target==='lite'?'AutoMsg-Lite-':'AutoMsg-')+version+'-'+s).find(n=>Array.isArray(r.assets)&&r.assets.some(a=>a.name===n&&a.state==='uploaded'&&a.size>0));
  if(!name)continue;
  list.push({v,version,tag:r.tag_name,name});
 }
 list.sort((a,b)=>cmp(b.v,a.v));
 const latest=list[0];if(!latest)return {state:'no_release'};
 return {state:cmp(latest.v,installed)>0?'available':'current',version:latest.version,preview:latest.v.preview,asset:latest.name,url:'https://github.com/'+repo+'/releases/tag/'+latest.tag};
}
async function checkRelease(current,channel,platform=process.platform,fetchImpl=globalThis.fetch,arch=process.arch,target='electron'){
 try{
  const r=await fetchImpl('https://api.github.com/repos/'+repo+'/releases?per_page=20',{headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(10000),redirect:'error'});
  if(!r.ok)return {state:'error',status:r.status};
  return selectRelease(await r.json(),current,channel,platform,arch,target);
 }catch{return {state:'error'};}
}
module.exports={selectRelease,checkRelease};
