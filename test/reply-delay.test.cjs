'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateDelay,publicDelay,delayMs}=require('../src/reply-delay.cjs');
const {createReception}=require('../src/whatsapp.cjs');
test('random delay is inclusive, validates integers and defaults to immediate',()=>{
 assert.deepEqual(publicDelay(null),{min:0,max:0});
 assert.equal(delayMs({min:2,max:5},(a,b)=>{assert.equal(a,2);assert.equal(b,6);return b-1;}),5000);
 assert.equal(delayMs({min:3,max:3}),3000);
 for(const bad of [{min:5,max:2},{min:-1,max:2},{min:1,max:61},{min:0.5,max:2},{min:'1',max:3}])assert.throws(()=>validateDelay(bad));
});
test('delayed replies release worker slots and opt-out and takeover cancel queued sends',async()=>{
 const sent=[],settings={kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{sent.push(to);return {ok:true,id:'out'+sent.length};}};
 const s=createReception({file:':memory:',getSettings:()=>settings,getReplyDelay:()=>({min:1,max:1}),getRules:()=>[{id:'p',intent:'Purchase',mode:'contains',keywords:['price'],reply:'Price?',priority:1}]});
 const enqueue=(id,from,text)=>s.enqueue([{id,from,text,name:'Customer',timestamp:Date.now()}]);
 try{
  for(let i=1;i<=5;i++)enqueue('m'+i,'88012345678'+i,'price');
  await new Promise(r=>setTimeout(r,60));assert.equal(sent.length,0);assert.equal(s.idle(),true);
  s.pause('880123456781',true);enqueue('stop','880123456782','stop');
  for(let i=0;i<80&&sent.length<3;i++)await new Promise(r=>setTimeout(r,25));
  assert.deepEqual(sent.sort(),['880123456783','880123456784','880123456785']);
 }finally{s.close();}
});

test('ad reception honors configured delay and records confirmation time, not inbound time',async()=>{
 const sent=[],phone='880123456789',arrival=Date.now(),begin=performance.now();
 const settings={kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeSend:async(_to,text)=>{sent.push({text,elapsed:performance.now()-begin});return {ok:true,id:'ad-menu-out'};}};
 const rules=[{id:'p',intent:'Purchase',mode:'contains',keywords:['price'],reply:'Price?',priority:1},{id:'d',intent:'Distributor',mode:'contains',keywords:['dealer'],reply:'Dealer?',priority:1}];
 const s=createReception({file:':memory:',getSettings:()=>settings,getReplyDelay:()=>({min:1,max:1}),getRules:()=>rules,burstDelayMs:1200});
 try{
  s.enqueue([{id:'ad-in',from:phone,text:'Hi',name:'Fixture',timestamp:arrival,referral:{type:'ad'}}]);
  await new Promise(r=>setTimeout(r,60));assert.equal(sent.length,0);
  for(let i=0;i<120&&s.conversation(phone)?.inbound[0]?.state!=='sent';i++)await new Promise(r=>setTimeout(r,25));
  assert.equal(sent.length,1);assert.match(sent[0].text,/1\. Buy products/);
  assert.ok(sent[0].elapsed>=990,sent[0].elapsed);
  const row=s.conversation(phone,true,20,{cursor:''}).inbound[0];
  assert.equal(row.state,'sent');assert.equal(row.received,arrival);
  assert.ok(row.auto_sent_at-row.received>=990);
 }finally{s.close();}
});
