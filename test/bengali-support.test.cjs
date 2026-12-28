'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {explicitRequestRole,compileRules}=require('../src/rules.cjs');
const {routeImage}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const {simulate}=require('../src/reception-tools.cjs');
const report='রিস্টার্ট দেওয়ার পরেও  ক্যামেরা কানেক্ট হচ্ছে না';
const rules=['Purchase','Distributor','OEM/ODM','Support'].map((intent,i)=>({
 id:'test'+i,intent,mode:'contains',receptionMode:'quick',priority:10,
 keywords:[intent.toLowerCase()],handoff:true,reply:intent,completion:intent
}));
test('Bengali device failure requires fault evidence',()=>{
 for(const text of [report,'কনেক্ট হচ্ছে না','কানেক্ট করতে পারছি না','ক্যামেরা কাজ করছে না','NVR অনলাইনে আসছে না','কানেক্ট হয় না'])
  assert.equal(explicitRequestRole(text),'support',text);
 for(const text of ['ক্যামেরার দাম কত','ক্যামেরা কানেক্ট করা যাবে কি','ক্যামেরা কানেক্ট হচ্ছে','রিস্টার্ট','2'])
  assert.notEqual(explicitRequestRole(text),'support',text);
});
test('caption and menu follow-up use the same locally protected support route',()=>{
 const route=routeImage(compileRules(rules),report,{first:true,account:'test'},'product');
 assert.equal(route.rule.intent,'Support');
 assert.equal(route.plan.state,null);
 const rows=simulate(rules,['Hi',report,'01700000000','2','3']);
 assert.equal(rows[1].intent,'Support');
 assert.equal(rows[1].language,'bn');
 assert.deepEqual(rows.slice(2).map(r=>r.state),['paused','paused','paused']);
 assert.equal(simulate(rules,['Hi','2'])[1].intent,'Distributor');
});
test('repeated photos, fault, phone and numeric replies never send sales material',async t=>{
 const sent=[],clock=1800000000000,phone='123456789';
 const account={enabled:true,kind:'native',phone:'12345',nativeSend:async(to,text,asset)=>{
  sent.push({text,asset});return {ok:true,id:'out'+sent.length};
 }};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>account,getRules:()=>rules});
 t.after(()=>s.close());
 async function send(id,text,attachment){
  s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock,attachment}]);
  for(let i=0;i<120&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(s.idle());
  return s.conversation(phone).inbound.find(row=>row.id===id);
 }
 for(const id of ['pic1','pic2'])await send(id,'',{kind:'image',mime:'image/jpeg',id});
 assert.equal(sent.length,1);
 assert.match(sent[0].text,/Distributor/);
 assert.equal((await send('fault',report)).intent,'Support');
 for(const text of ['01700000000','2','3'])await send('in'+text,text);
 assert.equal(sent.length,2);
 assert.equal(sent[1].text,'Support');
 assert.ok(!sent[1].asset);
});
