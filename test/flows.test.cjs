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

test('quantity steps accept clear unit expressions without guessing specifications or ranges',()=>{
 const r=rules[0],a=start(r,1000,'12345'),b=advance(r,a.state,'1',2000);
 for(const [input,value] of [['4 pcs','4'],['10 nos.','10'],['500 units','500'],['Quantity: 1,200','1200'],['４台','4'],['Qty 7 sets','7']]){
  const result=advance(r,b.state,input,3000);assert.equal(result.done,true,input);assert.equal(result.fields[1].value,value,input);
 }
 for(const input of ['4MP','NVR-16','10-20 pcs','10.5 units','0 pcs','1,2','4 pcs and 6 pcs','USD 100','-5']){
  const result=advance(r,b.state,input,3000);assert.equal(result.invalid,true,input);
 }
});

test('quantity steps distinguish CCTV specifications from explicit unit counts',()=>{
 const r={...rules[0],steps:[rules[0].steps[1]]},b=start(r,1000,'12345');
 for(const [input,value] of [['5 MP 4 nos','4'],['16CH NVR 2 pcs','2'],['JVS-N47-AOR 12 units','12'],['4G solar camera 3 sets','3'],['５ MP ４ nos.','4']]){
  const out=advance(r,b.state,input,3000);assert.equal(out.done,true,input);assert.equal(out.fields[0].value,value,input);
 }
 for(const input of ['5 MP','16CH NVR','NVR 10-20 pcs','NVR 10.5 pcs','2 pcs 4 pcs','NVR and DVR 2 pcs','USD 100 pcs','not 4 pcs','NVR 0 pcs','NVR 4 pcs or 6 pcs']){
  const out=advance(r,b.state,input,3000);assert.equal(out.invalid,true,input);
 }
 const other={...r,steps:[{field:'channels',question:'How many channels?',type:'number'}]};
 assert.equal(advance(other,start(other,1000,'12345').state,'16CH NVR 2 pcs',2000).invalid,true);
});
test('adjacent named product and quantity fields collect a clear combined answer only',()=>{
 const r={...rules[0],steps:[{field:'product',type:'text',question:'Product?'},{field:'quantity',type:'number',question:'Quantity?'},{field:'country',type:'text',question:'Country?'}]};
 const initial=start(r,1000,'12345');
 const next=advance(r,initial.state,'16CH NVR 2 pcs',2000);
 assert.equal(next.reply,'Country?');assert.equal(next.state.index,2);assert.deepEqual(next.fields,[{field:'product',value:'16CH NVR'},{field:'quantity',value:'2'}]);
 const finished=advance(r,next.state,'Malaysia',3000);assert.equal(finished.done,true);assert.equal(finished.fields[2].value,'Malaysia');
 const unclear=advance(r,initial.state,'Camera 2 pcs and NVR 4 pcs',2000);assert.equal(unclear.state.index,1);assert.equal(unclear.fields.length,1);
 const r2={...r,steps:r.steps.slice(0,2)};const complete=advance(r2,start(r2,1000,'12345').state,'5 MP 4 nos',2000);
 assert.equal(complete.done,true);assert.equal(complete.handoff,true);assert.deepEqual(complete.fields,[{field:'product',value:'5 MP'},{field:'quantity',value:'4'}]);
});
test('invalid flow answer uses the previously detected language while retaining configured question',()=>{
 const r=rules[0],initial=start(r,1000,'12345');
 const out=advance(r,{...initial.state,lang:'zh'},'unknown',2000);
 assert.equal(out.reply,'请提供有效的答案。\nProduct?\n1. Camera\n2. NVR');
 assert.equal(out.state.index,0);
});

test('quantity preserves the selected product and does not skip the configured attachment',()=>{
 const r={...rules[0],steps:[{field:'Product',type:'text',question:'Product?'},{field:'Quantity',type:'number',question:'Quantity?'}]};
 const p=advance(r,start(r,1000,'12345').state,'16 CH NVR',2000);
 const wrong=advance(r,p.state,'DVR 4 pcs',3000);
 assert.equal(wrong.invalid,true);assert.deepEqual(wrong.fields,p.fields);assert.equal(wrong.state.index,1);
 assert.deepEqual(advance(r,p.state,'16CH NVR 4 pcs',3000).fields,[{field:'Product',value:'16 CH NVR'},{field:'Quantity',value:'4'}]);
 const chosen=advance(rules[0],start(rules[0],1000,'12345').state,'２',2000);
 assert.equal(chosen.fields[0].value,'NVR');
 assert.equal(advance(rules[0],chosen.state,'Camera 4 pcs',3000).invalid,true);
 assert.equal(advance(rules[0],chosen.state,'NVR 4 pcs',3000).fields[1].value,'4');
 const withMedia={...r,steps:[r.steps[0],{...r.steps[1],mediaId:'01234567-89ab-cdef-0123-456789abcdef'}]};
 const kept=advance(withMedia,start(withMedia,1000,'12345').state,'NVR 4 pcs',2000);
 assert.equal(kept.state.index,1);assert.equal(kept.mediaId,withMedia.steps[1].mediaId);
});

test('multi-turn attachments follow branches',()=>{
 const crypto=require('node:crypto'),{simulate}=require('../src/reception-tools.cjs');
 const id=crypto.randomUUID(),other=crypto.randomUUID();
 const rules=validateRules([{id:'r',intent:'buy',mode:'contains',keywords:['buy'],priority:1,reply:'Hello',steps:[{field:'product',type:'choice',question:'Product?',choices:['A','B']},{field:'quantity',type:'number',question:'Quantity?',mediaId:id}],completion:'Done',completionMediaId:other}]);
 const turns=simulate(rules,['buy','1','10']);assert.equal(turns[1].mediaId,id);assert.equal(turns[2].mediaId,other);
});
