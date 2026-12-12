'use strict';
const gateway=require('./gateway.cjs');
function createMonitor({list,fetchImpl,now=Date.now,emit=()=>{}}){
 const entries=new Map(),inflight=new Set(),cancelled=new Set(),generations=new Map();
 let closed=false,offset=0,running=false;
 const get=id=>entries.get(id)||{state:'unknown',attempts:0,next:0};
 function reset(id){cancelled.add(id);entries.delete(id);generations.set(id,(generations.get(id)||0)+1);}
 function activate(id){cancelled.delete(id);}
 function forget(id){if(inflight.has(id))return false;entries.delete(id);cancelled.delete(id);generations.delete(id);return true;}
 async function check(a){
  if(closed||inflight.has(a.phone)||cancelled.has(a.phone))return;
  inflight.add(a.phone);
  const old=get(a.phone),g=a.gateway,generation=generations.get(a.phone)||0;
  const valid=()=>!closed&&!cancelled.has(a.phone)&&(generations.get(a.phone)||0)===generation;
  try{
   const status=await gateway.status(g,fetchImpl);
   if(!valid())return;
   const clock=now(),entry={...old,state:status.state,checked:clock,number:status.number||'',name:status.name||''};
   if(status.ok){entry.attempts=0;entry.next=0;}
   // Never restart an intentionally stopped, unpaired or starting session.
   if(g.autoReconnect&&status.state==='FAILED'&&clock>=old.next){
    if(old.attempts>=3){entry.attempts=0;entry.next=clock+3600000;}
    else{entry.attempts=old.attempts+1;entry.next=clock+Math.min(300000,30000*2**old.attempts);try{const r=await gateway.action(g,'restart','',fetchImpl);entry.lastRestart=r.ok?'requested':'HTTP '+r.status;}catch{entry.lastRestart='failed';}}
   }
   if(valid()){entries.set(a.phone,entry);if(entry.state!==old.state||entry.lastRestart!==old.lastRestart)emit(a.phone);}
  }catch{if(valid()){entries.set(a.phone,{...old,state:'unavailable',checked:now()});if(old.state!=='unavailable')emit(a.phone);}}
  finally{inflight.delete(a.phone);}
 }
 async function tick(){
  if(closed||running)return;running=true;
  try{const rows=list().filter(a=>a.kind==='gateway');if(!rows.length)return;const batch=Array.from({length:Math.min(rows.length,4)},(_,i)=>rows[(offset+i)%rows.length]);offset=(offset+batch.length)%rows.length;await Promise.all(batch.map(check));}finally{running=false;}
 }
 return {tick,get,reset,activate,forget,idle:id=>id===undefined?!running&&inflight.size===0:!inflight.has(id),close:()=>{closed=true;entries.clear();cancelled.clear();generations.clear();}};
}
module.exports={createMonitor};
