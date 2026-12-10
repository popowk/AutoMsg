'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs'),{validateFlow,start,advance}=require('../src/flows.cjs'),{periods}=require('../src/workbench.cjs');
test('branch forward or end; reject backward',()=>{
 const raw={id:'r',intent:'buy',reply:'',steps:[{field:'type',question:'Type?',type:'choice',choices:['A','B'],branches:[{answer:'B',target:'@end'}]},{field:'amount',question:'Amount?',type:'number'}],completion:'Done'};
 const r={...raw,...validateFlow(raw)},state=start(r,1000,'12345').state;
 assert.equal(advance(r,state,'2',2000).done,true);assert.equal(advance(r,state,'1',2000).state.index,1);
 assert.throws(()=>validateFlow({...raw,steps:[{...raw.steps[0],branches:[{answer:'B',target:'type'}]},raw.steps[1]]}));
});
test('manual reply requires pause and deduplicates; stats and customer search',async()=>{
 const clock=1800000000000,calls=[],phone='123456789',id='0123456789abcdef';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async(url,opt)=>{calls.push(opt);return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 s.enqueue([{id:'m1',from:phone,name:'Customer',text:'Hi',timestamp:clock}]);
 await assert.rejects(s.manualReply(phone,'Hello',id),/人工接管/);s.pause(phone,true);
 assert.equal((await s.manualReply(phone,'Hello',id)).state,'sent');assert.equal((await s.manualReply(phone,'Hello',id)).state,'sent');assert.equal(calls.length,1);
 assert.equal(s.conversation(phone).outgoing.length,1);assert.equal(s.search('Customer').length,1);assert.equal(s.stats().all.manual,1);assert.equal(s.stats().all.messages,1);assert.equal(periods(clock).lastWeek[1],periods(clock).week[0]);s.close();
});
