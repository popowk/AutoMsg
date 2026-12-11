'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createReception}=require('../src/whatsapp.cjs');
const tick=()=>new Promise(r=>setImmediate(r)),clock=1800000000000;
function setup(){
 const calls=[],waiting=new Map(),rules=['a','b'].map(word=>({id:word,intent:word,mode:'exact',keywords:[word],priority:1,reply:'reply '+word}));
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{
  const payload=JSON.parse(opt.body),key=payload.to+':'+payload.text.body;calls.push(key);
  return new Promise(resolve=>waiting.set(key,()=>{waiting.delete(key);resolve({ok:true,json:async()=>({messages:[{id:'out-'+key}]})});}));
 }});
 const message=(id,phone,text)=>({id,from:phone,name:'Customer',text,timestamp:clock});
 return {service,calls,waiting,message,release:key=>waiting.get(key)?.()};
}
test('three customers run concurrently, same customer remains ordered',async()=>{
 const {service:s,calls,waiting,message:m,release}=setup();
 try{
  s.enqueue([m('01','123456781','a'),m('02','123456781','b'),m('03','123456782','a'),m('04','123456783','a'),m('05','123456784','a')]);
  await tick();assert.deepEqual(calls,['123456781:reply a','123456782:reply a','123456783:reply a']);assert.equal(s.idle(),false);
  release('123456782:reply a');await tick();assert.equal(calls.at(-1),'123456784:reply a');assert.equal(calls.includes('123456781:reply b'),false);
  release('123456781:reply a');await tick();assert.equal(calls.at(-1),'123456781:reply b');
  for(const key of [...waiting.keys()])release(key);await tick();assert.equal(s.idle(),true);assert.equal(s.summary().messages.filter(m=>m.state==='sent').length,5);
 }finally{for(const key of [...waiting.keys()])release(key);s.close();await tick();}
});
test('opt out prevents subsequent replies',async()=>{
 const {service:s,calls,waiting,message:m,release}=setup();
 try{
  s.enqueue([m('01','123456781','a')]);await tick();
  s.enqueue([m('02','123456781','STOP'),m('03','123456781','b')]);release('123456781:reply a');await tick();
  assert.equal(calls.length,1);assert.equal(s.conversation('123456781').customer.opted_out,1);assert.equal(s.summary().messages.find(m=>m.id==='03').state,'opted_out_hold');
 }finally{for(const key of [...waiting.keys()])release(key);s.close();}
});
test('no-network updates stay synchronous',()=>{
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{s.enqueue(Array.from({length:20},(_,i)=>({id:String(i),from:'123456781',name:'A',text:'hi',timestamp:clock})));assert.equal(s.summary().messages.filter(m=>m.state==='disabled').length,20);assert.ok(s.idle());}finally{s.close();}
});

test('hot-update drain finishes in-flight work without starting queued replies, then resumes persisted queue',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-draining-')),file=path.join(dir,'messages.sqlite');
 let draining=false,s,release;const calls=[];
 const options={file,now:()=>clock,parallel:1,isDraining:()=>draining,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(to);if(calls.length===1)await new Promise(r=>{release=r;});return {ok:true,id:'out'+calls.length};}}),getRules:()=>[{id:'r',intent:'default',mode:'fallback',keywords:[],priority:1,reply:'Hello'}]};
 const m=(id,from)=>({id,from,name:'Customer',text:'Hi',timestamp:clock});
 try{
  s=createReception(options);s.enqueue([m('m1','123456781'),m('m2','123456782')]);await tick();assert.equal(calls.length,1);
  draining=true;s.enqueue([m('m3','123456783')]);release();await tick();
  assert.equal(s.idle(),true);assert.deepEqual(calls,['123456781']);
  assert.equal(s.summary().messages.filter(x=>x.state==='pending').length,2);
  s.close();s=null;draining=false;s=createReception(options);s.recover();
  for(let i=0;i<20&&!s.idle();i++)await tick();
  assert.equal(s.idle(),true);assert.deepEqual(calls,['123456781','123456782','123456783']);assert.equal(s.summary().messages.filter(x=>x.state==='sent').length,3);
 }finally{release?.();s?.close();await tick();fs.rmSync(dir,{recursive:true,force:true});}
});
test('hot-update drain does not discard or duplicate queued notifications when installation is deferred',async()=>{
 let draining=false,release;const calls=[];
 const s=createReception({file:':memory:',now:()=>clock,isDraining:()=>draining,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>({enabled:true,url:'https://example.test/webhook',format:'json'}),fetchImpl:async()=>{calls.push('notification');if(calls.length===1)await new Promise(r=>{release=r;});return {ok:true};}});
 try{
  const m=id=>({id,from:'123456781',name:'Customer',text:'Hi',timestamp:clock});
  s.enqueue([m('n1'),m('n2')]);await tick();assert.equal(calls.length,1);draining=true;s.enqueue([m('n3')]);release();await tick();
  assert.equal(s.idle(),true);assert.equal(calls.length,1);assert.equal(s.summary().messages.filter(m=>m.notification_state==='pending').length,2);
  draining=false;s.recover();for(let i=0;i<20&&!s.idle();i++)await tick();
  assert.equal(calls.length,3);assert.equal(s.summary().messages.filter(m=>m.notification_state==='sent').length,3);
 }finally{release?.();s.close();await tick();}
});
