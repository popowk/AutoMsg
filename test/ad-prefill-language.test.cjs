'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {adPrefillReplyLanguage}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const text='能帮我查看一件商品的价格吗？',ad={type:'ad',headline:'Looking for CCTV Distributors in Nigeria'};
test('only a known first ad price prompt plus English copy overrides reply language',()=>{
 const opts={first:true,ad,region:'NG'};
 assert.equal(adPrefillReplyLanguage(text,opts),'en');
 assert.equal(adPrefillReplyLanguage('能帮我查看一件商品的价格吗？我需要二十台球机',opts),'');
 assert.equal(adPrefillReplyLanguage('请用中文回复',opts),'');
 for(const extra of [{first:false},{region:'CN'},{previousLanguage:'zh'},{ad:{...ad,headline:''}},{ad:{...ad,headline:'CCTV Nigeria'}},{ad:{...ad,type:'post'}}])assert.equal(adPrefillReplyLanguage(text,{...opts,...extra}),'');
});
test('advertisement keeps original Chinese inquiry, replies in English without saving it as verified language',async()=>{
 const sent=[],phone='2348012345678',clock=1800000000000;
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(_to,body)=>{sent.push(body);return {ok:true,id:'mock-'+sent.length};}};
 const rules=[{id:'p',intent:'Purchase',mode:'contains',keywords:['price'],priority:1,reply:'Which product would you like?',locales:{zh:{reply:'请问您想了解什么产品？'}},steps:[]}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>rules});
 try{
  s.enqueue([{id:'ad-a',from:phone,text,name:'Fixture',timestamp:clock,referral:ad}]);
  for(let i=0;i<50&&!sent.length;i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(sent,['Which product would you like?']);
  await new Promise(r=>setImmediate(r));
  assert.equal(s.contactRow(phone).language,'');
  const row=s.conversation(phone).inbound[0];
  assert.equal(row.body,text);assert.equal(JSON.parse(row.decision_trace).languageEvidence,'ad_prefill_crosscheck');
  s.enqueue([{id:'zh-next',from:phone,text:'我需要报价，请问摄像头价格多少？',name:'Fixture',timestamp:clock+1000}]);
  for(let i=0;i<50&&sent.length<2;i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.contactRow(phone).language,'zh');
  assert.match(sent[1],/请问您想了解什么产品/);
 }finally{s.close();}
});
