'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createReception}=require('../src/whatsapp.cjs');
test('chat shows only confirmed automatic messages and distinguishes wait, duplicates, takeover and unknown results',()=>{
 const script=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const code=script.slice(script.indexOf('function showConfirmedAutoReply('),script.indexOf('function chatReceiptText('));
 const {confirmed,result}=new Function(code+';return {confirmed:showConfirmedAutoReply,result:chatInboundResult};')();
 assert.equal(confirmed({state:'sent',reply:'Original text'}),true);
 for(const state of ['cooldown','paused','failed','uncertain','interrupted','sending','pending'])assert.equal(confirmed({state,reply:'Original text'}),false,state);
 assert.match(result({state:'cooldown',reply:'Old menu'}),/未发送.*重复/);
 assert.match(result({state:'paused'}),/人工接管 · 未自动回复/);
 assert.match(result({state:'peer_away_reply'}),/未发送.*离线/);
 assert.match(result({state:'uncertain'}),/结果未知/);
 assert.match(result({state:'unmatched',decision_trace:'{"kind":"ad_wait"}'}),/等待客户/);
 assert.equal(result({state:'sent',auto_delay_ms:null,auto_queue_ms:null}),'');
 const timed={state:'sent',auto_delay_ms:1000,auto_queue_ms:1200};
 assert.equal(result(timed),'');
 const details=new Function('element',code+';return chatDeliveryDetail;')((tag,text)=>({tag,text,append(...nodes){this.nodes=nodes;}}));
 assert.equal(details({}),null);assert.equal(details(timed).tag,'details');
 assert.equal(details(timed).nodes[0].text,'消息详情');assert.equal(details(timed).nodes[1].text,'计划延迟 1 秒 · 本地排队 1.2 秒');
 assert.match(script,/if\(showConfirmedAutoReply\(m\)\)items.push/);
});
test('delayed auto-reply stores requested wait and observed queue time independently of confirmation',async()=>{
 const sent=[],phone='2348012345678',rule={id:'p',intent:'Purchase',mode:'contains',keywords:['price','quote'],reply:'Price enquiry received',priority:1};
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async()=>{
  sent.push(Date.now());await new Promise(r=>setTimeout(r,30));return {ok:true,id:'remote-'+sent.length};
 }};
 const s=createReception({file:':memory:',getSettings:()=>settings,getRules:()=>[rule],getReplyDelay:()=>({min:1,max:1})});
 const incoming=(id,text)=>s.enqueue([{id,from:phone,text,name:'Fixture',timestamp:Date.now()}]);
 const waitFor=async(id,state)=>{
  for(let i=0;i<150;i++){
   const row=s.conversation(phone,true,20,{cursor:''})?.inbound.find(m=>m.id===id);
   if(row?.state===state)return row;
   await new Promise(r=>setTimeout(r,25));
  }
  assert.fail('did not reach '+state+' for '+id);
 };
 try{
  incoming('first','price');
  const pending=await waitFor('first','pending');
  assert.equal(pending.auto_delay_ms,1000);assert.equal(pending.auto_queue_ms,-1);assert.equal(sent.length,0);
  const first=await waitFor('first','sent');
  assert.equal(first.auto_delay_ms,1000);assert.ok(first.auto_queue_ms>=990,first.auto_queue_ms);
  assert.ok(first.auto_sent_at>=sent[0]+20);
  incoming('repeat','quote');
  const repeated=await waitFor('repeat','cooldown');
  assert.equal(repeated.auto_delay_ms,1000);assert.ok(repeated.auto_queue_ms>=990,repeated.auto_queue_ms);assert.equal(repeated.auto_sent_at,0);
  assert.equal(sent.length,1);
 }finally{s.close();}
});
