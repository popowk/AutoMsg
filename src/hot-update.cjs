'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX=4*1024*1024,REPO='popowk/AutoMsg';
const version=s=>/^\d+\.\d+\.\d+$/.test(String(s))?s.split('.').map(Number):null;
function compare(a,b){const x=version(a),y=version(b);if(!x||!y)throw Error('Invalid version');for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;}
const allowed=name=>/^[a-zA-Z0-9_-]+\.(cjs|js|html|css)$/.test(name)&&!['main.cjs','hot-update.cjs'].includes(name);
function verify(bytes,trust){
 if(!trust?.key||!trust.abi||bytes.length>MAX)throw Error('Update trust unavailable or package too large');
 const envelope=JSON.parse(bytes.toString('utf8'));
 if(typeof envelope.payload!=='string'||typeof envelope.signature!=='string')throw Error('Invalid envelope');
 const raw=Buffer.from(envelope.payload,'base64');
 const key=crypto.createPublicKey(trust.key);
 if(key.asymmetricKeyType!=='ed25519'||!crypto.verify(null,raw,key,Buffer.from(envelope.signature,'base64')))throw Error('Invalid update signature');
 const p=JSON.parse(raw.toString('utf8'));
 if(p.format!==1||p.abi!==trust.abi||!version(p.version)||!['stable','preview'].includes(p.channel)||!Array.isArray(p.files)||!p.files.length||p.files.length>100)throw Error('Incompatible hot update');
 const names=new Set();let total=0;
 for(const file of p.files){
  if(!allowed(file.name)||names.has(file.name)||typeof file.data!=='string')throw Error('Invalid file');
  names.add(file.name);const data=Buffer.from(file.data,'base64');total+=data.length;if(total>MAX)throw Error('Package too large');
 }
 for(const name of ['server.cjs','index.html','ui.js','ui.css'])if(!names.has(name))throw Error('Incomplete runtime');
 return p;
}
function atomic(file,bytes){const tmp=file+'.tmp';fs.writeFileSync(tmp,bytes,{mode:0o600});fs.renameSync(tmp,file);}
function createHot({root,trust,installed,fetchImpl=globalThis.fetch}){
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 const stateFile=path.join(root,'state.json'),bundle=v=>path.join(root,v+'.bundle');
 let state={active:null,pending:null,trial:null,rejected:null};
 try{state={...state,...JSON.parse(fs.readFileSync(stateFile,'utf8'))};}catch{}
 const save=()=>atomic(stateFile,JSON.stringify(state));
 const clear=v=>{if(version(v))try{fs.unlinkSync(bundle(v));}catch{}};
 function load(v){if(!version(v)||compare(v,installed)<=0)return null;try{const p=verify(fs.readFileSync(bundle(v)),trust);return p.version===v?p:null;}catch{return null;}}
 function boot(){
  // A previous launch exited before confirming that the local service started.
  if(state.trial){state.rejected=state.trial;clear(state.trial);state.trial=null;state.pending=null;save();}
  if(state.pending&&!load(state.pending)){clear(state.pending);state.pending=null;save();}
  if(state.active&&!load(state.active)){clear(state.active);state.active=null;save();}
  const p=load(state.pending)||load(state.active);
  if(!p)return {version:installed,dir:null,trial:false};
  const trial=p.version===state.pending;
  const dir=path.join(root,'runtime-'+p.version);
  try{
   fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{mode:0o700});
   for(const file of p.files)fs.writeFileSync(path.join(dir,file.name),Buffer.from(file.data,'base64'),{mode:0o600,flag:'wx'});
   if(trial){state.trial=p.version;save();}
   return {version:p.version,dir,trial};
  }catch{if(trial){state.rejected=p.version;state.pending=null;state.trial=null;clear(p.version);save();return boot();}return {version:installed,dir:null,trial:false};}
 }
 function healthy(){
  if(state.trial){const previous=state.active;state.active=state.trial;state.pending=null;state.trial=null;save();clear(previous);}
  for(const name of fs.readdirSync(root))if(/^runtime-\d+\.\d+\.\d+$/.test(name)&&name!=='runtime-'+state.active)try{fs.rmSync(path.join(root,name),{recursive:true,force:true});}catch{}
 }
 async function bounded(response){if(!response.ok)throw Error('Download HTTP '+response.status);if(Number(response.headers?.get('content-length'))>MAX)throw Error('Package too large');const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>MAX)throw Error('Package too large');chunks.push(Buffer.from(chunk));}return Buffer.concat(chunks);}
 async function check(current,channel){
  if(!trust?.key)return {state:'unconfigured'};
  const staged=load(state.pending);
  if(staged&&(channel==='preview'||staged.channel==='stable'))return {state:'staged',version:staged.version,channel:staged.channel};
  if(state.pending){clear(state.pending);state.pending=null;save();}
  const res=await fetchImpl('https://api.github.com/repos/'+REPO+'/releases?per_page=20',{headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error('Release HTTP '+res.status);
  const rows=await res.json();if(!Array.isArray(rows))throw Error('Invalid release list');
  const options=rows.filter(r=>!r.draft&&(channel==='preview'||!r.prerelease)).map(r=>{const match=/^v(\d+\.\d+\.\d+)(-preview)?$/.exec(r.tag_name);return match&&Boolean(match[2])===Boolean(r.prerelease)?{v:match[1],tag:r.tag_name,channel:r.prerelease?'preview':'stable',assets:r.assets}:null;}).filter(Boolean).filter(r=>compare(r.v,current)>0&&(!state.rejected||compare(r.v,state.rejected)>0)).sort((a,b)=>compare(b.v,a.v));
  const latest=options[0];if(!latest)return {state:'current'};
  const asset='AutoMsg-'+latest.v+'-hot.json';
  if(!latest.assets?.some(a=>a.name===asset&&a.state==='uploaded'&&a.size>0&&a.size<=MAX))return {state:'full_required',version:latest.v};
  const response=await fetchImpl('https://github.com/'+REPO+'/releases/download/'+latest.tag+'/'+asset,{signal:AbortSignal.timeout(30000)});
  const bytes=await bounded(response);
  let p;try{p=verify(bytes,trust);}catch(e){if(e.message==='Incompatible hot update')return {state:'full_required',version:latest.v};throw e;}
  if(p.version!==latest.v||p.channel!==latest.channel||compare(p.version,current)<=0)throw Error('Update version/channel mismatch');
  atomic(bundle(p.version),bytes);state.pending=p.version;save();return {state:'staged',version:p.version,channel:p.channel};
 }
 function cancelPending(){if(state.pending&&!state.trial){clear(state.pending);state.pending=null;save();}}
 return {boot,healthy,check,cancelPending};
}
module.exports={MAX,allowed,verify,compare,createHot};
