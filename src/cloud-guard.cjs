'use strict';
const {createHash}=require('node:crypto');
// In-memory, keyed by endpoint/model/credential; never expose or log credentials.
function createCloudGuard({now=Date.now,ledger=null}={}){
 const entries=new Map(),usage=new Map(),requestCounts=new Map(),characterCounts=new Map();
 const fingerprint=(kind,s)=>createHash('sha256').update(JSON.stringify([kind,s?.url||'',s?.model||'',s?.region||'',s?.key||''])).digest('hex');
 function clear(kind,s){entries.delete(fingerprint(kind,s));}
 function status(kind,s){
  const e=entries.get(fingerprint(kind,s));return e&&e.until>now()?{state:'cooldown',retryAt:e.until,reason:e.reason}:{state:'ready'};
 }
 function counters(kind){
  const day=new Date(now()+8*3600000).toISOString().slice(0,10);
  let c=usage.get(kind);
  if(!c||c.day!==day){c={day,started:0,succeeded:0,failed:0,blocked:0};usage.set(kind,c);}
  return c;
 }
 function requestsToday(kind){
  const day=new Date(now()+8*3600000).toISOString().slice(0,10),local=requestCounts.get(kind);
  return Math.max(ledger?.summary(kind)?.today?.requests||0,local?.day===day?local.count:0);
 }
 function budget(kind,s){
  if(kind==='translation'){
   const month=new Date(now()+8*3600000).toISOString().slice(0,7),local=characterCounts.get(kind);
   return {field:'characters',period:'month',used:Math.max(ledger?.summary(kind)?.monthly?.characters||0,local?.month===month?local.count:0),limit:s?.monthlyCharacters??1800000};
  }
  if(kind==='intent'||kind==='speech')return {field:'requests',period:'day',used:requestsToday(kind),limit:s?.dailyRequests??(kind==='intent'?1000:100)};
  return null;
 }
 function reserveRequests(kind,s,delta){
  const cap=budget(kind,s),n=delta.requests||0,chars=delta.characters||0;
  const blocked=(message)=>{counters(kind).blocked++;recordUsage(kind,{blocked:1});const error=Error(message);error.budget=true;throw error;};
  // Fail closed if the local usage file cannot be trusted. Never start an
  // uncounted provider request after a failed reservation write.
  if(n>0&&cap&&ledger?.summary(kind)?.storageHealthy===false)blocked('用量记录不可用，已暂停云端调用');
  if(n>0&&cap&&cap.used+(cap.field==='characters'?chars:n)>cap.limit)blocked('已达到本地调用预算');
  if(n>0)requestCounts.set(kind,{day:new Date(now()+8*3600000).toISOString().slice(0,10),count:requestsToday(kind)+n});
  if(n>0&&kind==='translation')characterCounts.set(kind,{month:new Date(now()+8*3600000).toISOString().slice(0,7),count:cap.used+chars});
  recordUsage(kind,delta);
  if(n>0&&cap&&ledger?.summary(kind)?.storageHealthy===false)blocked('用量保存失败，已暂停云端调用');
 }
 function summary(kind,s){const e=entries.get(fingerprint(kind,s)),health=status(kind,s),cap=budget(kind,s);return {...health,...(cap?{budget:cap}:{}),state:!s?.enabled?'disabled':cap&&ledger?.summary(kind)?.storageHealthy===false?'budget_unavailable':cap&&cap.used>=cap.limit?'budget_exhausted':e?.probing?'checking':health.state==='cooldown'?'cooldown':e?.until?'recovering':e?.lastSuccess?'available':'unverified',...counters(kind),...(ledger?{usage:ledger.summary(kind)}:{}),lastSuccess:e?.lastSuccess||0};}
 function recordUsage(kind,delta,at=now()){try{ledger?.record(kind,delta,at);}catch{}}
 async function run(kind,s,task,{probe=false}={}){
  const key=fingerprint(kind,s);
  let e=entries.get(key);
  if(!e){
   e={until:0,reason:'',failures:0,probing:false,lastSuccess:0};
   if(entries.size>=128)entries.delete(entries.keys().next().value);
   entries.set(key,e);
  }
  const blocked=e.until>now(),halfOpen=e.until>0;
  const c=counters(kind);
  if(e.probing||blocked&&!probe){
   c.blocked++;recordUsage(kind,{blocked:1});
   const error=Error('云端服务暂时暂停，请稍后重试');error.cooldown=true;throw error;
  }
  const recovery=halfOpen||probe;
  if(recovery)e.probing=true;
  const startedAt=now();c.started++;recordUsage(kind,{started:1},startedAt);
  try{
   const result=await task();c.succeeded++;recordUsage(kind,{succeeded:1},startedAt);e.lastSuccess=now();
   // A concurrent earlier success must not clear a newly opened cooldown.
   if(entries.get(key)===e&&(recovery||!e.until)){e.until=0;e.reason='';e.failures=0;}
   return result;
  }catch(error){
   if(error?.budget)throw error;
   c.failed++;recordUsage(kind,{failed:1},startedAt);
   if(entries.get(key)===e){
    const code=error?.status,transient=error?.transient===true||[500,502,503,504].includes(code);
    let delay=0,reason='';
    if([401,403].includes(code)){delay=300000;reason='credentials';}
    else if(code===402){delay=600000;reason='quota';}
    else if(code===429){delay=Math.max(30000,Number.isFinite(error.retryAfterMs)?error.retryAfterMs:60000);reason='rate_limit';}
    else if(transient&&++e.failures>=3){delay=30000;reason='unavailable';}
    if(delay){e.until=Math.max(e.until,now()+delay);e.reason=reason;}
    else if(recovery&&e.until>0)e.until=Math.max(e.until,now()+30000);
   }
   throw error;
  }finally{if(recovery)e.probing=false;}
 }
 return {run,clear,status,summary,recordUsage,reserveRequests};
}
const sharedCloudGuard=createCloudGuard();
module.exports={createCloudGuard,sharedCloudGuard};
