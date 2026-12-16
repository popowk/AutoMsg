'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {isQuietAcknowledgement}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');

test('quiet acknowledgment requires the whole message, ignoring case and benign suffixes',()=>{
 for(const body of ['Ok','oKaY!','ＯＫ。','OK, thank you.','Okay thanks!','GoT  iT👌','Noted','well noted!','RECEIVED.','acknowledged','thx','Ty','understood.','收到！','好的，谢谢','明白了','知道了。','Merci','Gracias','ঠিক আছে','धन्यवाद','👍🏽'])assert.equal(isQuietAcknowledgement(body),true,body);
 for(const body of ['OK?','ＯＫ？','okay, can you quote 20?','OK, I need help with my recorder','Thanks for nothing, it still won’t start','thank you; please send your catalog','收到，但是还是打不开','not okay','I have a Nokia','yes','sure','','ok 100 pcs','ok no','👍 Please quote','noted: send it today','STOP'])assert.equal(isQuietAcknowledgement(body),false,body);
});

test('standalone confirmations remain in the chat but trigger neither destination nor desktop/pending badges',async()=>{
 let clock=1800000000000;const webhooks=[],desktop=[],phone='123456789';
 const cfg={enabled:true,format:'json',url:'https://fixture.test/hook',handoffReminder:true,handoffMinutes:1,
            secondary:{enabled:true,format:'json',url:'https://fixture.test/other'}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false,phone:'12345',nativeReady:()=>true,nativeSend:async()=>({ok:true,id:'manual-remote'})}),getRules:()=>[],getNotification:()=>cfg,onInbound:n=>desktop.push(n),fetchImpl:async(url,options)=>{webhooks.push([url,JSON.parse(options.body)]);return {ok:true};}});
 const settle=async()=>{for(let i=0;i<15;i++)await new Promise(resolve=>setImmediate(resolve));};
 const inbound=async(id,text,extra={})=>{s.enqueue([{id,text,from:phone,name:'Fixture',timestamp:clock+=1000,...extra}]);await settle();};
 try{
  await inbound('first','I need a quote');
  s.pause(phone,true);
  await s.manualReply(phone,'Here is our quote','1234567890abcdef1234567890abcdef');
  await inbound('ack','oKaY!!!');
  await inbound('thx','OK, THANK YOU.');
  await inbound('emoji','👍');
  assert.equal(s.contactRow(phone).pending_manual,0);
  assert.equal(s.contactRow(phone).paused,1);
  assert.equal(s.conversation(phone).inbound.find(r=>r.id==='ack').body,'oKaY!!!');
  assert.equal(s.conversation(phone).inbound.find(r=>r.id==='ack').quiet_ack,1);
  assert.deepEqual(desktop,[1]);
  clock+=61000;s.recover();await settle();
  assert.deepEqual(webhooks.map(([,body])=>body.message_id),['first','first']);
  await inbound('request','OK, can you quote 20?');
  const since=s.contactRow(phone).pending_since;
  assert.ok(since);
  await inbound('ack-after-request','Received?'); // not a quiet confirmation: question mark preserved
  await inbound('quiet-after-request','NOTED.');
  assert.equal(s.contactRow(phone).pending_since,since);
  await inbound('exhibit','OK',{attachment:{kind:'image',caption:'OK',mime:'image/png'}});
  clock+=61000;s.recover();await settle();
  const grouped=webhooks.filter(([url,body])=>url===cfg.url&&body.message_id==='request');
  assert.equal(grouped.length,1);
  assert.deepEqual(grouped[0][1].handoff_messages.map(x=>x.message_id),['request','ack-after-request','exhibit']);
  assert.deepEqual(webhooks.filter(([url])=>url===cfg.secondary.url).map(([,b])=>b.message_id),['first','request','ack-after-request','exhibit']);
  assert.deepEqual(desktop,[1,1,1,1]);
 }finally{s.close();}
});
