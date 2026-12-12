'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,validateRules}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs'),{simulate}=require('../src/reception-tools.cjs'),{createReception}=require('../src/whatsapp.cjs');
const clock=Date.parse('2026-12-11T08:00:00Z'),account='12345';
const purchase={id:'purchase',intent:'Purchase',priority:20,mode:'contains',keywords:['price','buy'],reply:'Thank you.',steps:[{field:'Product',question:'Which product?',type:'text'},{field:'Quantity',question:'How many?',type:'number'}],completion:'Our team will follow up.',handoff:true};
const support={id:'support',intent:'Support',priority:10,mode:'contains',keywords:['warranty','broken'],reply:'Please describe the issue.'};
const welcome={id:'welcome',intent:'Welcome',priority:1,mode:'welcome',keywords:[],reply:'Welcome to our company.'};
const rules=validateRules([purchase,support,welcome]);
test('direct first message enters flow and unknown first message generates numbered directory',()=>{
 const m=compileRules(rules);
 const direct=routeIntent(m,'I need a price',{first:true,clock,account});
 assert.equal(direct.rule.id,'purchase');assert.match(direct.plan.reply,/Which product/);assert.equal(direct.plan.menu,undefined);
 const unknown=routeIntent(m,'Hello',{first:true,clock,account});
 assert.equal(unknown.plan.menu,true);assert.match(unknown.plan.reply,/Welcome to our company/);assert.match(unknown.plan.reply,/1\. Purchase\n2\. Support/);
 assert.equal(routeIntent(m,'２',{state:unknown.plan.state,clock,account}).rule.id,'support');
 assert.equal(routeIntent(m,'Purchase',{state:unknown.plan.state,clock,account}).rule.id,'purchase');
 assert.equal(routeIntent(m,'What is the price?',{state:unknown.plan.state,clock,account}).rule.id,'purchase');
 assert.equal(routeIntent(m,'9',{state:unknown.plan.state,clock,account}).plan.menu,true);
 assert.equal(routeIntent(m,'2',{state:unknown.plan.state,clock:clock+1800001,account}),null);
 assert.equal(routeIntent(m,'2',{state:unknown.plan.state,clock,account:'other'}),null);
});
test('disabled and hidden rules are omitted and stale directory selections never switch to another business',()=>{
 const original=routeIntent(compileRules(rules),'Hello',{first:true,clock,account}).plan.state;
 const updated=compileRules(validateRules([{...purchase,enabled:false},{...support,priority:30},welcome]));
 const result=routeIntent(updated,'1',{state:original,clock,account});
 assert.equal(result.plan.menu,true);assert.match(result.plan.reply,/1\. Support/);
 const hidden=compileRules(validateRules([{...purchase,menu:false},support,welcome]));
 assert.equal(routeIntent(hidden,'buy',{first:true,clock,account}).rule.id,'purchase');
 assert.doesNotMatch(routeIntent(hidden,'Hi',{first:true,clock,account}).plan.reply,/Purchase/);
});
test('directory simulation enters actual workflow and preserves answer handling',()=>{
 const turns=simulate(rules,['Hi','1','Camera','10','Hello']);
 assert.equal(turns[0].state,'directory');assert.equal(turns[1].intent,'Purchase');
 assert.equal(turns[2].reply,'How many?');assert.equal(turns[3].state,'handoff');
 assert.deepEqual(turns[3].fields,[{field:'Product',value:'Camera'},{field:'Quantity',value:'10'}]);assert.equal(turns[4].state,'paused');
});
test('real reception sends directory once and follows its selection without misclassifying customer',async()=>{
 const calls=[],phone='123456789',other='987654321';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const msg=(id,from,text)=>({id,from,text,name:'Customer',timestamp:clock});
 const settle=async()=>{for(let i=0;i<40&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  s.enqueue([msg('m1',phone,'Hello'),msg('m2',other,'price')]);await settle();
  assert.equal(s.conversation(phone).customer.intent,'');assert.equal(s.conversation(other).customer.intent,'Purchase');
  assert.match(calls.find(c=>c.to===phone).text,/1\. Purchase/);assert.match(calls.find(c=>c.to===other).text,/Which product/);
  s.enqueue([msg('m3',phone,'1'),msg('m4',phone,'Camera'),msg('m5',phone,'10')]);await settle();
  assert.equal(s.conversation(phone).customer.intent,'Purchase');assert.equal(s.conversation(phone).customer.paused,1);
  assert.deepEqual(calls.filter(c=>c.to===phone).slice(1).map(c=>c.text),['Thank you.\n\nWhich product?','How many?','Our team will follow up.']);
 }finally{s.close();}
});

test('simulation and reception collect product plus quantity in one customer answer',async()=>{
 const input='5 MP 4 nos',turns=simulate(rules,['buy',input]);
 assert.equal(turns[1].state,'handoff');assert.deepEqual(turns[1].fields,[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'}]);
 const calls=[],phone='123456789';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  for(const [i,text] of ['buy',input].entries()){s.enqueue([{id:'combined'+i,from:phone,name:'Customer',text,timestamp:clock}]);await settle();}
  assert.deepEqual(calls,['Thank you.\n\nWhich product?','Our team will follow up.']);
  const c=s.summary().contacts[0];assert.equal(c.paused,1);assert.equal(c.completed,1);assert.deepEqual(JSON.parse(c.fields),turns[1].fields);
 }finally{s.close();}
});
