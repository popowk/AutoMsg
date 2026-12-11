'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifySignature,extract,createReception}=require('../src/whatsapp.cjs');
test('validates raw Meta signature and extracts only configured number',()=>{
 const raw=Buffer.from('{}'),sig='sha256='+crypto.createHmac('sha256','secret').update(raw).digest('hex');
 assert.equal(verifySignature(raw,sig,'secret'),true);assert.equal(verifySignature(Buffer.from('x'),sig,'secret'),false);
 const payload={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'12345'},contacts:[{wa_id:'123456789',profile:{name:'Customer'}}],messages:[{id:'m1',from:'123456789',timestamp:'1800000000',type:'text',text:{body:'Price'}}]}}]}]};
 assert.equal(extract(payload,'12345')[0].name,'Customer');assert.equal(extract(payload,'99999').length,0);
});
test('deduplication, reply cooldown and manual pause',async()=>{
 const clock=1800000000000,calls=[];
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,version:'v25.0',phone:'12345',token:'test'}),getRules:()=>[{id:'r',intent:'price',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?'}],fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 const msg={id:'m1',from:'123456789',name:'Customer',text:'Price?',timestamp:clock};
 service.enqueue([msg,msg]);await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 service.enqueue([{...msg,id:'m2'}]);await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 service.pause(msg.from,true);service.enqueue([{...msg,id:'m3'}]);await new Promise(r=>setImmediate(r));
 assert.equal(service.summary().messages.find(x=>x.id==='m3').state,'paused');assert.equal(calls.length,1);service.close();
});

test('equal-timestamp messages preserve receipt order and welcome the first arrival',async()=>{
 const clock=1800000000000,phone='123456789',calls=[];
 const rules=[
  {id:'welcome',intent:'welcome',priority:1,mode:'welcome',keywords:[],reply:'Welcome'},
  {id:'fallback',intent:'fallback',priority:1,mode:'fallback',keywords:[],reply:'Follow-up'}
 ];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body).text.body);return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 try{
  const msg={from:phone,name:'Customer',text:'Hi',timestamp:clock};
  s.enqueue([{...msg,id:'z-first'},{...msg,id:'a-second'}]);
  for(let i=0;i<20&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.idle(),true);
  const byId=Object.fromEntries(s.summary().messages.map(m=>[m.id,m]));
  assert.equal(byId['z-first'].reply,'Welcome');
  assert.equal(byId['a-second'].reply,'Follow-up');
  assert.deepEqual(calls,['Welcome','Follow-up']);
  assert.deepEqual(s.conversation(phone).inbound.map(m=>m.id),['a-second','z-first']);
 }finally{s.close();}
});
