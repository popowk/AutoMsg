'use strict';
// Offline comparison against an already-open, read-only snapshot. The caller
// supplies local rules only. No service credentials, outbound transports,
// media downloads or customer text in the result. Historical replies are
// evidence, never added to an inbound prompt or accepted as ground truth.
const {DatabaseSync}=require('node:sqlite');
const {createReception}=require('../src/whatsapp.cjs');
const {compileRules}=require('../src/rules.cjs');
const {createLearning,labels}=require('../src/intent-learning.cjs');
const parse=s=>{try{return JSON.parse(s)||{};}catch{return {};}};
const counts=(a,f)=>Object.fromEntries(Object.entries(Object.groupBy(a,f)).map(([k,v])=>[k,v.length]));
const count=(a,f)=>a.filter(f).length;
const offline=async()=>{throw Error('Offline replay');};
function actual(x){
 const tr=parse(x?.decision_trace);
 const name=tr.recognizedIntent||x?.intent||tr.intent;
 return name==='Technical support'?'Support':name||'';
}
async function review({file,rules,presentation=null,priority='ai',enabled=true,mediaLimit=16*1024*1024}){
 const db=new DatabaseSync(file,{readOnly:true});
 let s;
 try{
  db.exec('PRAGMA query_only=ON; BEGIN');
  const q=sql=>db.prepare(sql).all();
  const inbound=q("SELECT rowid AS n,id,phone,body,received,state,intent,reply,remote_id,decision_trace,attachment,referral FROM messages ORDER BY received,rowid");
  const outgoing=q("SELECT rowid AS n,phone,created,state,body,remote_id,attachment FROM outgoing ORDER BY created,rowid");
  const staff=outgoing.filter(x=>['sent','device_sent','device_history'].includes(x.state));
  const saved=q("SELECT m.rowid AS n,r.status,r.label FROM intent_reviews r JOIN messages m ON m.id=r.id");
  const auto=inbound.filter(x=>x.state==='sent'&&x.remote_id&&x.reply);
  const delivered=outgoing.filter(x=>x.state==='review_sent'&&x.remote_id);
  const matcher=compileRules(rules,presentation);
  const learn=createLearning(db,{now:Date.now,matcher:()=>matcher,getConfig:()=>({priority,enabled}),fetchImpl:offline,writable:()=>false});
  const samples=learn.replay(),labeled=learn.replay('labeled'),active=learn.replay('active');
  const test=a=>a?.available?[count(a.rows,x=>x.passed),a.rows.length]:null;
  const events=[...inbound.map(x=>({x,at:x.received})),...staff.map(x=>({x,at:x.created,staff:true}))].sort((a,b)=>a.at-b.at||Number(!a.staff)-Number(!b.staff)||a.x.n-b.x.n);
  const people=new Set(inbound.map(x=>x.phone)),newest=new Map(),lastStaff=new Map();
  for(const x of inbound)newest.set(x.phone,x.n);
  for(const x of staff)lastStaff.set(x.phone,x.created);
  const responded=x=>(lastStaff.get(x.phone)||0)>=x.received;
  let clock=events[0]?.at||Date.now(),sent=0;
  const account={enabled:true,kind:'native',phone:'10000000',nativeReady:()=>true,nativeSend:async()=>({ok:true,id:'sim-'+(++sent)})};
  s=createReception({file:':memory:',account:account.phone,now:()=>clock,getSettings:()=>account,getRules:()=>rules,getPresentation:()=>presentation,fetchImpl:offline});
  // Preserve configured attachment IDs with inert stubs. No PDF data needed.
  const assets=new Map(q('SELECT id,kind,mime FROM media').map(x=>[x.id,{...x,name:'attachment',data:Buffer.alloc(0)}]));
  s.media.get=id=>assets.get(id);
  const settle=async t=>{
   clock=t;await s.drain();
   for(let i=0;i<1000&&!s.idle();i++)await new Promise(r=>setImmediate(r));
   if(!s.idle())throw Error('Replay worker timeout');
  };
  const deadlines=[];
  for(const {x,at,staff:out} of events){
   while(deadlines.length&&deadlines[0]<at)await settle(deadlines.shift());
   clock=at;
   const a=parse(x.attachment);
   const attachment=x.attachment?{kind:a.kind,mime:a.mime,size:a.size,unavailable:a.unavailable,caption:a.caption,name:a.kind?.endsWith('_call')?a.name:'attachment'}:undefined;
   s.enqueue([{from:x.phone,id:(out?'staff':'msg')+x.n,name:'',outgoing:!!out,timestamp:at,text:x.body||'',referral:parse(x.referral),attachment}]);
   await settle(at);if(!out)deadlines.push(at+300000);
  }
  while(deadlines.length)await settle(deadlines.shift());
  await settle(clock+1000);
  const rows=new Map();
  for(const phone of people){
   let cursor;
   do{
    const page=s.conversation(phone,false,[],200,{cursor});
    if(!page)break;
    for(const m of page.inbound)rows.set(Number(m.id.slice(3)),m);
    cursor=page.nextCursor;
   }while(cursor);
  }
  if(rows.size!==inbound.length)throw Error('Incomplete history replay '+rows.size+'/'+inbound.length);
  const changes=[],differences=[],open=[],uncertain=[],simulated=[...rows.values()];
  for(const x of inbound){
   const m=rows.get(x.n),from=actual(x),to=actual(m);
   if(m.state==='unmatched'&&!responded(x)&&newest.get(x.phone)===x.n)open.push(x.n);
   if(from!==to&&x.state==='sent')changes.push([x.n,from,to,m.state,responded(x)]);
   if(['uncertain','interrupted'].includes(x.state))uncertain.push(x.n);
  }
  for(const x of saved){
   const predicted=actual(rows.get(x.n));
   if(predicted!==labels[x.label])differences.push([x.n,x.status,labels[x.label],predicted]);
  }
  const affected=inbound.filter(x=>parse(x.attachment).size>mediaLimit);
  return {inbound:inbound.length,contacts:people.size,original:counts(inbound,x=>x.state),auto: auto.length,priorCorrections:delivered.length,
   staff:staff.length,out:counts(outgoing,x=>x.state),withLaterStaff:count(inbound,responded),autoWithLaterStaff:count(auto,responded),
   checks:{holdout:samples.heldOut?samples.groups[0]:null,ad:test(samples.adChecks),business:test(samples.briefChecks),labeled:labeled.summary,active:active.groups[0],observed:samples.observed.all},
   simulated:counts(simulated,m=>m.state),oversize:affected.map(x=>x.n),open,uncertain,changes,differences,
   transitions:inbound.map(x=>[x.n,actual(rows.get(x.n)),rows.get(x.n).state,!!rows.get(x.n).reply,responded(x)])};
 }finally{s?.close();db.close();}
}
module.exports={review};
