'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,validateRules}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const clock=Date.parse('2026-12-16T01:00:00Z'),account='12345';
const rules=validateRules([
 {id:'purchase',intent:'Purchase',priority:20,mode:'contains',keywords:['price'],reply:'Sales reply.'},
 {id:'support',intent:'Support',priority:10,mode:'contains',keywords:['broken'],reply:'Support reply.'}
]);
test('separate welcome and language messages send one menu, then a named importer inquiry is handed off once',async()=>{
 const calls=[],phone='9779800000000';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const put=async(id,text)=>{
  s.enqueue([{id,from:phone,name:'Synthetic',text,timestamp:clock}]);
  for(let i=0;i<60&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);
 };
 try{
  await put('m1','Hello');
  assert.equal(calls.length,1);
  assert.match(calls[0].text,/Purchase/);
  await put('m2','Can you talk in english ?');
  await put('m3','Hello!');
  assert.equal(calls.length,1);
  await put('m4','Where is your importer location In Kathmandu nepal ?');
  assert.equal(calls.length,2);
  assert.match(calls[1].text,/check for a suitable distributor/i);
  assert.doesNotMatch(calls[1].text,/Reply with a number/);
  assert.equal(s.conversation(phone).customer.paused,1);
 }finally{s.close();}
});
test('language-only follow-ups preserve the existing menu but a real request or explicit menu command still works',()=>{
 const m=compileRules(rules),opts={clock,account};
 const state=routeIntent(m,'Hello',{...opts,first:true}).plan.state;
 for(const input of ['Can you talk in english ?', 'English please.', 'Hello']){
  const result=routeIntent(m,input,{...opts,state});
  assert.equal(result.plan.reply,'',input);
  assert.deepEqual(result.plan.state,state);
 }
 assert.equal(routeIntent(m,'My camera is broken, can you speak English?',{...opts,state}).rule.id,'support');
 assert.match(routeIntent(m,'show the menu',{...opts,state}).plan.reply,/Purchase/);
 assert.equal(routeIntent(m,'Where is your importer location In Kathmandu nepal ?', {...opts,state}).plan.fields[0].value,'Kathmandu nepal');
});

test('menu-only sales selections keep the PDF and use the full sales close, while detailed requests keep their reply',()=>{
 const {quickSalesReply}=require('../src/sales-templates.js');
 const pdf='01234567-89ab-cdef-0123-456789abcdef';
 const quick=(id,intent,priority,keywords)=>({id,intent,priority,keywords,mode:'contains',receptionMode:'quick',reply:quickSalesReply('en'),completion:quickSalesReply('en',true),completionMediaId:pdf,handoff:true});
 const m=compileRules(validateRules([
  quick('oem','OEM/ODM',40,['custom branding']),
  quick('buy','Purchase',30,['buy']),
  quick('dealer','Distributor',20,['become a distributor']),
  {id:'support',intent:'Support',priority:10,mode:'contains',receptionMode:'quick',keywords:['broken'],reply:'Support reply.'}
 ]));
 const opts={clock,account};
 const state=routeIntent(m,'Hello',{...opts,first:true}).plan.state;
 const full='Explore our products! Our sales manager will contact you soon. Leave a message with your requirements for faster assistance.';
 for(const input of ['3','Distributor','2']) {
  const {plan}=routeIntent(m,input,{...opts,state});
  assert.equal(plan.reply,full,input);
  assert.equal(plan.mediaId,pdf);
  assert.equal(plan.handoff,true);
 }
 assert.equal(routeIntent(m,'I want to buy 100 solar cameras.',{...opts,state}).plan.reply,quickSalesReply('en'));
 assert.equal(routeIntent(m,'4',{...opts,state}).plan.reply,'Support reply.');
});
