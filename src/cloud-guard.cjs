'use strict';
const {createHash}=require('node:crypto');
// In-memory, keyed by endpoint/model/credential; never expose or log credentials.
function createCloudGuard({now=Date.now,ledger=null}={}){
 const entries=new Map(),usage=new Map(),requestCounts=new Map();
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
 function reserveRequests(kind,s,delta){
  const n=delta.requests||0,limit=s?.dailyRequests??(kind==='intent'?1000:Infinity),used=requestsToday(kind);
  if(n>0&&used+n>limit){
   counters(kind).blocked++;recordUsage(kind,{blocked:1});
   const error=Error('已达到本地每日调用预算');error.budget=true;throw error;
  }
  if(n>0)requestCounts.set(kind,{day:new Date(now()+8*3600000).toISOString().slice(0,10),count:used+n});
  recordUsage(kind,delta);
 }
 function summary(kind,s){const e=entries.get(fingerprint(kind,s)),health=status(kind,s);return {...health,...(kind==='intent'?{budget:{used:requestsToday(kind),limit:s?.dailyRequests??1000}}:{}),state:!s?.enabled?'disabled':kind==='intent'&&requestsToday(kind)>=(s?.dailyRequests??1000)?'budget_exhausted':e?.probing?'checking':health.state==='cooldown'?'cooldown':e?.until?'recovering':e?.lastSuccess?'available':'unverified',...counters(kind),...(ledger?{usage:ledger.summary(kind)}:{}),lastSuccess:e?.lastSuccess||0};}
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
