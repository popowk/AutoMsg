'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {isPeerAwayReply}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const away="Thank you for your message. We're unavailable right now, but will respond as soon as possible.";
test('only the whole known away template is recognized',()=>{
 assert.equal(isPeerAwayReply(away),true);
 assert.equal(isPeerAwayReply(away.replace("We're","WE’RE").replace('message. ','message.\n')),true);
 for(const text of [away+' Please quote 20 cameras.', 'Please quote 20 cameras. '+away, 'We are unavailable right now', 'Thank you for your message.','Do you have an away message?'])assert.equal(isPeerAwayReply(text),false);
});
test('standard peer away message is retained, does not reply or change language, and does not consume the first greeting',async()=>{
 const sent=[],phone='2348012345678';let clock=1800000000000;
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(_to,text)=>{sent.push(text);return {ok:true,id:'out-'+sent.length};}};
 const rules=[{id:'p',intent:'Purchase',mode:'contains',keywords:['price'],reply:'Please specify product',locales:{zh:{reply:'请注明产品'}},steps:[],priority:1}];
 const s=createReception({file:':memory:',getRules:()=>rules,getSettings:()=>settings,now:()=>clock});
 const inbound=async(id,from,text,extra={})=>{
  s.enqueue([{id,from,text,name:'Fixture',timestamp:clock+=1000,...extra}]);
  for(let i=0;i<50;i++)await new Promise(r=>setImmediate(r));
 };
 try{
  await inbound('initial-away',phone,away);
  assert.equal(s.contactRow(phone).language,'');
  const row=s.conversation(phone).inbound[0];
  assert.equal(row.body,away);assert.equal(row.reply,'');assert.equal(row.state,'peer_away_reply');
  assert.equal(sent.length,0);
  await inbound('greeting',phone,'你好');
  assert.match(sent[0],/您好|请/);
  const language=s.contactRow(phone).language,intent=s.contactRow(phone).intent;assert.equal(language,'zh');
  await inbound('later-away',phone,away);
  assert.equal(s.contactRow(phone).language,language);assert.equal(s.contactRow(phone).intent,intent);assert.equal(sent.length,1);
  await inbound('real-quote',phone,away+' Please quote the price.');
  assert.equal(s.contactRow(phone).intent,'Purchase');assert.equal(sent.length,2);
 }finally{s.close();}
});
