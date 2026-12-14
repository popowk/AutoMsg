'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {specialRequest}=require('../src/special-requests.cjs');
const {compileRules,validateRules}=require('../src/rules.cjs'),{routeIntent}=require('../src/intent-menu.cjs'),{createReception}=require('../src/whatsapp.cjs');
test('verified business details and uncertain special requests are distinguished',()=>{
 for(const t of ['Email ID','mail id','Share your email ID','email pls'])assert.equal(specialRequest(t)?.reply,'info@jovision.com',t);
 for(const t of ['Where are you located?','Company address','你们公司在哪里','Où êtes-vous','Dónde está su empresa','Công ty bạn ở đâu'])assert.equal(specialRequest(t)?.kind,'location',t);
 assert.match(specialRequest('Where are you located?').reply,/Jinan/);assert.equal(specialRequest('Where is your factory?').kind,'special_followup');assert.match(specialRequest('frais de livraison').reply,/vérifier/);
 assert.equal(specialRequest('Your website?').reply,'https://www.jovision.com/');
 assert.match(specialRequest('technical support phone').reply,/136 9860 6826/);
 for(const t of ['What is your MOQ?','What does it cost to be one of your distributors?','Do you have a local distributor in Kenya?','Can you ship to Ghana?','What is the delivery time?','How much is the sample cost?','Payment terms','代理费用是多少','多久发货']){
  const result=specialRequest(t,'en');assert.equal(result?.kind,'special_followup',t);assert.equal(result.handoff,true,t);assert.match(result.reply,/check the details/);
 }
 for(const t of ['my email is abc@example.com','I want to buy cameras','Solar CCTV 20 pcs','What is the price?','Price list','Malaysia','camera not working','my address is Nairobi','I have stock'])assert.equal(specialRequest(t),null,t);
});
test('known FAQ preserves active purchase and commercial follow-up transfers to human without changing lead fields',async()=>{
 const clock=1800000000000,phone='123456789',calls=[],rules=validateRules([{id:'purchase',intent:'Purchase',priority:10,mode:'contains',keywords:['buy','price'],reply:'Thanks',steps:[{field:'Product',type:'text',question:'Which product?'},{field:'Quantity',type:'number',question:'How many?'}],completion:'Thank you',handoff:true}]);
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(p,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const push=async(id,text)=>{s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock}]);for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 try{
  await push('a','buy');await push('b','NVR');await push('c','Where are you located?');
  assert.match(calls[2],/Jinan/);assert.equal(s.contactRow(phone).intent,'Purchase');assert.equal(s.contactRow(phone).paused,0);
  await push('d','What are your payment terms?');assert.match(calls[3],/check the details/);assert.equal(s.contactRow(phone).intent,'Purchase');assert.equal(s.contactRow(phone).paused,1);assert.match(s.contactRow(phone).fields,/NVR/);
  await push('e','20');assert.equal(calls.length,4);
 }finally{s.close();}
 const m=compileRules(rules),opts={clock,account:'12345',first:true};
 const active=routeIntent(m,'buy',opts).plan.state,faq=routeIntent(m,'Your email?',{...opts,state:active});
 assert.deepEqual(faq.plan.state,active);assert.equal(faq.plan.sideReply,true);assert.equal(faq.plan.handoff,false);
});
