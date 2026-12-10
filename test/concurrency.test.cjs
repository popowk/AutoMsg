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
