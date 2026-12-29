'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {proxyURL}=require('./proxy.cjs');
const {createReleaseReader}=require('./releases.cjs');
const MAX=4*1024*1024,REPO='popowk/AutoMsg';
const product='AutoMsg-Lite';
const version=s=>/^\d+\.\d+\.\d+$/.test(String(s))?s.split('.').map(Number):null;
function compare(a,b){const x=version(a),y=version(b);if(!x||!y)throw Error('Invalid version');for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;}
const allowed=name=>/^[a-zA-Z0-9_-]+\.(cjs|js|html|css)$/.test(name)&&!['main.cjs','hot-update.cjs','proxy-transport.cjs'].includes(name);
const digest=bytes=>'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
function verify(bytes,trust,expected){
 if(!trust?.abi||bytes.length>MAX)throw Error('Update compatibility unavailable or package too large');
 if(typeof expected!=='string'||!/^sha256:[0-9a-f]{64}$/.test(expected)||digest(bytes)!==expected)throw Error('Update checksum mismatch');
 const p=JSON.parse(bytes.toString('utf8'));
 if(p.target!=='lite'||trust.target!=='lite')throw Error('Incompatible hot update');
 if(p.format!==2||p.abi!==trust.abi||!version(p.version)||!['stable','preview'].includes(p.channel)||!Array.isArray(p.files)||!p.files.length||p.files.length>100)throw Error('Incompatible hot update');
 const names=new Set();let total=0;
 for(const file of p.files){
  if(!file||typeof file.name!=='string'||!allowed(file.name)||names.has(file.name)||typeof file.data!=='string'||file.data.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(file.data))throw Error('Invalid file');
  names.add(file.name);const data=Buffer.from(file.data,'base64');total+=data.length;if(total>MAX)throw Error('Package too large');
 }
 for(const name of ['server.cjs','index.html','ui.js','ui.css'])if(!names.has(name))throw Error('Incomplete runtime');
 return p;
}
function atomic(file,bytes){const tmp=file+'.tmp';fs.writeFileSync(tmp,bytes,{mode:0o600});fs.renameSync(tmp,file);}
function createHot({root,trust,installed,fetchImpl=globalThis.fetch,manual=false,readRows=createReleaseReader(fetchImpl)}){
 if(trust&&trust.target!=='lite')throw Error('Invalid update target');
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 const stateFile=path.join(root,'state.json'),bundle=v=>path.join(root,v+'.bundle');
 let state={active:null,pending:null,trial:null,rejected:null,approved:null,digests:{},blocked:null};
 try{state={...state,...JSON.parse(fs.readFileSync(stateFile,'utf8'))};}catch{}
 if(!state.digests||typeof state.digests!=='object'||Array.isArray(state.digests))state.digests={};
 for(const k of ['active','pending','trial','rejected','approved'])if(!version(state[k]))state[k]=null;
 const save=()=>atomic(stateFile,JSON.stringify(state));
 const clear=v=>{if(version(v)){try{fs.unlinkSync(bundle(v));}catch{}delete state.digests[v];}};
 function load(v){if(!version(v)||compare(v,installed)<=0)return null;try{const p=verify(fs.readFileSync(bundle(v)),trust,state.digests[v]);return p.version===v?p:null;}catch{return null;}}
 // Record bounded diagnostics only. Exceptions can contain customer data or URLs.
 function failures(){return Array.isArray(state.failures)?state.failures.slice(-10):[];}
 function rejectBoot(v,phase='启动检查',error){
  if(!version(v)||![state.active,state.pending,state.trial].includes(v))return false;
  const code=/^[A-Z][A-Z0-9_]{1,39}$/.test(error?.code||'')?error.code:
   ['TypeError','SyntaxError','RangeError','ReferenceError'].includes(error?.name)?error.name:'';
  const failure={version:v,at:Date.now(),phase,code};
  state.failures=[...failures(),failure].slice(-10);
  console.warn('AutoMsg hot rollback',JSON.stringify(failure));
  if(!state.rejected||compare(v,state.rejected)>0)state.rejected=v;
  for(const k of ['active','pending','trial','approved'])if(state[k]===v)state[k]=null;
  clear(v);save();return true;
 }
 function boot(){
  // A previous launch exited before confirming that the local service started.
  if(state.trial)rejectBoot(state.trial,'试运行未完成即退出');
  if(state.rejected&&compare(state.rejected,installed)<=0){
   if(!failures().some(f=>f.version===state.rejected))state.failures=[...failures(),{version:state.rejected,phase:'旧版未记录原因',at:null,code:''}].slice(-10);
   state.rejected=null;save();
  }
  // Verify each candidate only once per boot. The verified package object
  // remains local to this synchronous operation; no trusted mutable cache.
  const pending=load(state.pending),active=load(state.active);
  if(state.pending&&!pending){clear(state.pending);state.pending=null;state.approved=null;save();}
  if(state.active&&!active){clear(state.active);state.active=null;save();}
  const p=(!manual||state.approved===state.pending?pending:null)||active;
  if(!p)return {version:installed,dir:null,trial:false};
  const trial=p.version===state.pending;
  const dir=path.join(root,'runtime-'+p.version);
  try{
   fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{mode:0o700});
   for(const file of p.files)fs.writeFileSync(path.join(dir,file.name),Buffer.from(file.data,'base64'),{mode:0o600,flag:'wx'});
   if(trial){state.trial=p.version;save();}
   return {version:p.version,dir,trial};
  }catch(e){rejectBoot(p.version,'解包写入',e);return boot();}
 }
 function healthy(){
  if(state.trial){const previous=state.active;state.active=state.trial;if(state.rejected&&compare(state.active,state.rejected)>=0)state.rejected=null;state.pending=null;state.approved=null;state.trial=null;clear(previous);save();}
  const retained=new Set([state.active,state.pending,state.trial].filter(Boolean));
  let changed=false;
  for(const name of fs.readdirSync(root)){
   const runtime=/^runtime-(\d+\.\d+\.\d+)$/.exec(name),packageFile=/^(\d+\.\d+\.\d+)\.bundle(?:\.tmp)?$/.exec(name);
   if(runtime&&runtime[1]!==state.active)try{fs.rmSync(path.join(root,name),{recursive:true,force:true});}catch{}
   else if(packageFile&&!retained.has(packageFile[1]))try{fs.unlinkSync(path.join(root,name));delete state.digests[packageFile[1]];changed=true;}catch{}
  }
  for(const v of Object.keys(state.digests))if(!retained.has(v)){delete state.digests[v];changed=true;}
  if(changed)save();
 }
 async function bounded(response,limit=MAX,label='Download'){
  if(!response.ok||!response.body||Number(response.headers?.get('content-length'))>limit){
   try{await response.body?.cancel?.();}catch{}
   if(!response.ok)throw Error(label+' HTTP '+response.status);
   if(!response.body)throw Error(label+' response missing');
   throw Error(label+' too large');
  }
  const chunks=[];let size=0;
  for await(const chunk of response.body){size+=chunk.length;if(size>limit)throw Error(label+' too large');chunks.push(Buffer.from(chunk));}
  return Buffer.concat(chunks,size);
 }
 const checks=new Map();let checkTail=Promise.resolve();
 function check(current,channel,proxy='',retry=''){
  const key=JSON.stringify([current,channel,proxy,retry]);if(checks.has(key))return checks.get(key);
  const pending=checkTail.then(()=>performCheck(current,channel,proxy,retry));checks.set(key,pending);
  checkTail=pending.catch(()=>{});void pending.finally(()=>{if(checks.get(key)===pending)checks.delete(key);}).catch(()=>{});return pending;
 }
 async function performCheck(current,channel,proxy,retry){
  if(!trust?.abi)return {state:'unconfigured'};
  const rejected=state.rejected&&compare(state.rejected,current)>0?state.rejected:null;
  if(retry&&(!manual||retry!==rejected))throw Error('重试版本已变化');
  const rollback=()=>({state:'rollback',version:rejected});
  const pending=load(state.pending),staged=pending&&compare(pending.version,current)>0&&(channel==='preview'||pending.channel==='stable')&&(!state.rejected||compare(pending.version,state.rejected)>0||manual&&pending.version===rejected)?pending:null;
  const stagedResult=()=>({state:'staged',version:staged.version,channel:staged.channel,...(staged.version===rejected?{manualOnly:true}:{})});
  const blocked=state.blocked&&version(state.blocked.version)&&compare(state.blocked.version,current)>0&&(channel==='preview'||state.blocked.channel==='stable')?state.blocked:null;
  const blockedResult=b=>({state:b.state,version:b.version,...(staged?{cachedVersion:staged.version}:{}),...(channel==='preview'&&b.channel==='stable'?{releaseChannel:'stable'}:{})});
  if(state.pending&&!staged){clear(state.pending);state.pending=null;state.approved=null;save();}
  // An approved or trial runtime is immutable until the next boot resolves it.
  if(staged&&(state.approved===staged.version||state.trial===staged.version))return stagedResult();
  let rows;
  try{
   rows=await readRows();
  }catch(e){if(blocked&&(!staged||compare(blocked.version,staged.version)>0))return blockedResult(blocked);if(staged)return stagedResult();if(rejected)return rollback();throw e;}
  const options=rows.filter(r=>!r.draft&&(channel==='preview'||!r.prerelease)).map(r=>{const match=/^v(\d+\.\d+\.\d+)(-preview)?$/.exec(r.tag_name);return match&&Boolean(match[2])===Boolean(r.prerelease)?{v:match[1],tag:r.tag_name,channel:r.prerelease?'preview':'stable',assets:r.assets}:null;}).filter(Boolean).filter(r=>compare(r.v,current)>0&&(!state.rejected||compare(r.v,state.rejected)>0||retry===r.v)).sort((a,b)=>compare(b.v,a.v));
  const latest=options[0];
  if(retry&&latest?.v!==retry)throw Error('发布版本已变化，请重新检查');
  if(!latest&&!staged&&!blocked&&rejected)return rollback();
  if(staged&&(!latest||compare(latest.v,staged.version)<=0)){if(blocked&&compare(blocked.version,staged.version)>0)return blockedResult(blocked);return stagedResult();}if(!latest)return blocked?blockedResult(blocked):{state:'current'};
  // Keep a verified compatible pending package if the newer download fails.
  const markBlocked=kind=>{state.blocked={state:kind,version:latest.v,channel:latest.channel};save();return blockedResult(state.blocked);};
  const fullRequired=()=>markBlocked('full_required');
  try{
  const asset=product+'-'+latest.v+'-hot.json';
  const record=latest.assets?.find(a=>a.name===asset&&a.state==='uploaded'&&a.size>0&&a.size<=MAX);
  if(!record)return fullRequired();
  if(!/^sha256:[0-9a-f]{64}$/.test(record.digest||''))throw Error('GitHub release checksum unavailable');
  const direct='https://github.com/'+REPO+'/releases/download/'+latest.tag+'/'+asset,mirror=proxyURL(proxy);
  // An explicitly configured mirror is preferred, not a slow fallback.
  // Direct GitHub remains available when the mirror is unavailable.
  const choices=mirror?[mirror+direct,direct]:[direct];let bytes,p,lastError;
  for(const url of choices){try{
   const response=await fetchImpl(url,{signal:AbortSignal.timeout(30000)});
   const candidate=await bounded(response);if(candidate.length!==record.size)throw Error('Update checksum or size mismatch');
   // verify() hashes before parsing. Once the checksum proves these are
   // the official bytes, an ABI mismatch cannot be fixed by another mirror.
   try{p=verify(candidate,trust,record.digest);}catch(e){if(e.message==='Incompatible hot update')return fullRequired();throw e;}
   bytes=candidate;break;
  }catch(e){lastError=e;}}
  if(!bytes)throw lastError||Error('Download failed');
  if(p.version!==latest.v||p.channel!==latest.channel||compare(p.version,current)<=0)throw Error('Update version/channel mismatch');
  atomic(bundle(p.version),bytes);const previous=state.pending;state.digests[p.version]=record.digest;state.pending=p.version;state.approved=null;state.blocked=null;save();
  if(previous&&previous!==p.version){clear(previous);save();}
  return {state:'staged',version:p.version,channel:p.channel,...(retry?{manualOnly:true}:{})};
  }catch(e){if(staged&&state.pending===staged.version)return markBlocked('newer_failed');throw e;}
 }
 function approvePending(v,channel){const p=load(state.pending);if(!p||p.version!==v||!(channel==='preview'||p.channel==='stable')||state.blocked&&version(state.blocked.version)&&compare(state.blocked.version,v)>0&&(channel==='preview'||state.blocked.channel==='stable'))return false;state.approved=v;save();return true;}
 function cancelPending(){if(state.pending&&!state.trial){clear(state.pending);state.pending=null;state.approved=null;save();}}
 return {boot,healthy,check,approvePending,cancelPending,rejectBoot,failures};
}
module.exports={MAX,allowed,verify,digest,compare,createHot};
