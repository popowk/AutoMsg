'use strict';
const fs=require('node:fs'),path=require('node:path');
const FIELDS=['started','succeeded','failed','blocked','requests','characters','audioMs','unknownDuration'];
const dayOf=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
function createCloudUsage(file,{now=Date.now}={}){
 let days={},healthy=true,unreadable=false;
 try{
  const stat=fs.statSync(file);if(stat.size>512*1024)throw Error('usage too large');
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  if(saved.version!==1||!saved.days||typeof saved.days!=='object'||Array.isArray(saved.days))throw Error('invalid usage');
  // Sparse counters are valid, but malformed values must not reset a used budget.
  const restored={};
  for(const [day,row] of Object.entries(saved.days)){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day||!row||typeof row!=='object'||Array.isArray(row))throw Error('invalid usage day');
   for(const kind of ['speech','translation','intent'])if(Object.hasOwn(row,kind)){
    const counters=row[kind];
    if(!counters||typeof counters!=='object'||Array.isArray(counters))throw Error('invalid usage counters');
    for(const k of FIELDS)if(Object.hasOwn(counters,k)&&(!Number.isSafeInteger(counters[k])||counters[k]<0))throw Error('invalid usage counter');
    restored[day]??={};restored[day][kind]=Object.fromEntries(FIELDS.map(k=>[k,counters[k]??0]));
   }
  }
  days=restored;
 }catch(e){if(e.code!=='ENOENT'){healthy=false;unreadable=true;}}
 function persist(){
  if(unreadable)return; // preserve damaged source; never silently reset a paid-service budget
  const temp=file+'.tmp';
  try{
   const cutoff=dayOf(now()-400*86400000);
   for(const d of Object.keys(days))if(d<cutoff)delete days[d];
   fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
   fs.writeFileSync(temp,JSON.stringify({version:1,days}),{mode:0o600});fs.renameSync(temp,file);
   healthy=true;
  }catch{healthy=false;try{fs.unlinkSync(temp);}catch{}}
 }
 function record(kind,delta,at=now()){
  if(!['speech','translation','intent'].includes(kind))return;
  const valid=FIELDS.filter(k=>Number.isSafeInteger(delta[k])&&delta[k]>0);
  if(!valid.length)return;
  const day=dayOf(at),row=(days[day]??={}),c=(row[kind]??={});let changed=false;
  for(const k of valid){const before=c[k]||0,after=Math.min(Number.MAX_SAFE_INTEGER,before+delta[k]);if(after!==before){c[k]=after;changed=true;}}
  if(changed||!healthy)persist();
 }
 function summary(kind){
  const day=dayOf(now()),month=day.slice(0,7),today={},monthly={};
  for(const k of FIELDS){today[k]=days[day]?.[kind]?.[k]||0;monthly[k]=0;}
  for(const [d,row] of Object.entries(days))if(d.startsWith(month))for(const k of FIELDS)monthly[k]=Math.min(Number.MAX_SAFE_INTEGER,monthly[k]+(row[kind]?.[k]||0));
  return {day,month,today,monthly,storageHealthy:healthy};
 }
 return {record,summary};
}
module.exports={createCloudUsage};
