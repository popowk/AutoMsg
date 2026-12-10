'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateRules}=require('../src/rules.cjs');
const {start,advance}=require('../src/flows.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const rules=validateRules([{id:'r',intent:'采购',keywords:['buy'],priority:1,mode:'contains',reply:'Welcome',level:'high',steps:[{field:'product',question:'Product?',type:'choice',choices:['Camera','NVR']},{field:'quantity',question:'Quantity?',type:'number'}],completion:'Thank you',handoff:true}]);
test('flow validation, choices, number, expiry and modification',()=>{
 const r=rules[0],a=start(r,1000,'12345');assert.match(a.reply,/1\. Camera/);
 const b=advance(r,a.state,'2',2000);assert.equal(b.fields[0].value,'NVR');
 assert.equal(advance(r,b.state,'no',3000).invalid,true);
 const c=advance(r,b.state,'100',4000);assert.equal(c.done,true);assert.equal(c.handoff,true);assert.equal(c.fields[1].value,'100');
 assert.equal(advance(r,a.state,'1',a.state.expires),null);
 assert.equal(advance({...r,completion:'Changed'},a.state,'1',2000),null);
});
test('flow reception collects answers and pauses after completion',async()=>{
 const clock=1800000000000, replies=[];
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{replies.push(JSON.parse(opt.body).text.body);return {ok:true,json:async()=>({messages:[{id:'out'+replies.length}]})};}});
 for(const [i,text] of ['buy','1','100'].entries()){
   service.enqueue([{id:'m'+i,from:'123456789',name:'Customer',text,timestamp:clock}]);await new Promise(r=>setImmediate(r));
 }
 assert.equal(replies.length,3);assert.equal(replies[2],'Thank you');const c=service.summary().contacts[0];assert.equal(c.level,'high');assert.equal(c.paused,1);assert.equal(c.completed,1);assert.equal(JSON.parse(c.fields)[1].value,'100');service.close();
});
