'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateRules,compileRules,explicitRequestRole}=require('../src/rules.cjs');
const {simulate,previewIntent}=require('../src/reception-tools.cjs');
const {updateQuickSales,supportReplies}=require('../src/sales-templates.js');
const {createReception}=require('../src/whatsapp.cjs');
const {routeIntent,semanticMode}=require('../src/intent-menu.cjs');
const roles=[['Purchase',['buy','purchase','price','quotation']],['Distributor',['distributor','dealer','reseller']],['OEM/ODM',['OEM','ODM','private label']],['Support',['support','password','reset','warranty','broken']]];
const base=roles.map(([intent,keywords])=>({id:intent,intent,mode:'contains',priority:intent==='Support'?50:10,keywords,reply:intent==='Support'?supportReplies.en:'Sales',handoff:true}));
const rules=validateRules(updateQuickSales(base));
const letter=`
Distributor

Hello Jovision Team,

I am a proprietor of a trading company in Dhaka, Bangladesh.

We are interested in taking distributorship of Jovision CCTV products for Bangladesh market. We are already working in sourcing, import and distribution business.

Please share the details:
1. Do you have any authorized distributor in Bangladesh already?
2. Distributor price list for IP Camera (2MP/4MP/5MP), NVR (4CH/8CH/16CH), PoE Switch, and accessories
3. MOQ and distributor target / policy
4. Warranty and after-sales support policy for Bangladesh
5. FOB Shenzhen/Guangzhou price, carton packing, size and weight
6. Sample order process

We can start with a trial order and expand step by step.

Company: Example Trading
Name: Demo
WhatsApp: +880XXXXXXXXXX
Email: demo@example.invalid
Country: Bangladesh

Looking forward to your reply. Thank you.
`.trim();
test('a distribution application outranks reseller pricing and after-sales policy in a menu reply or first message',async()=>{
 for(const message of [letter,letter.slice(letter.indexOf('Hello')),letter.replaceAll('\n',' '),
  'We are applying for an exclusive dealership. Please share the after-sales support policy.',
  'We are interested in becoming your authorized distributor. Please share warranty and price details.',
  'Distributor\nPlease share the distributor price list, MOQ, warranty and after-sales support policy.',
  'How can I obtain distribution rights? Do you have a distributor in Dhaka?']){
  assert.equal(explicitRequestRole(message),'distributor',message);
  for(const rs of [rules,base]){
   for(const turns of [[message],['Hi',message]]){
    const turn=simulate(rs,turns,{preferSemantic:true,semantic:{intent:'support'}}).at(-1);
    assert.equal(turn.intent,'Distributor',message);
    assert.equal(turn.reason.kind,'explicit_request');
    assert.notEqual(turn.reply,supportReplies.en);
   }
  }
 }
 let calls=0;
 const preview=await previewIntent(rules,letter,{enabled:true,priority:'ai',key:'test'},{fetchImpl:()=>{calls++;throw Error('unexpected network');}});
 assert.equal(preview.turn.intent,'Distributor');assert.equal(calls,0);
});
test('partner policies remain distinct from faults, negations and existing dealer lookups',()=>{
 for(const message of ['I am a distributor. My camera is broken and I need technical support.',
  'I am interested in taking distributorship. I forgot the password for my NVR.',
  'Distributor\nI want to file a warranty claim for my camera. Please help.',
  'I am not interested in taking distributorship. I need technical support.',
  'We are applying for a dealership but our sample is not working. Need technical support.']){
  assert.equal(simulate(rules,['Hi',message]).at(-1).intent,'Support',message);
 }
 assert.equal(simulate(rules,['Hi','Do you have an authorized distributor in Dhaka?']).at(-1).intent,'Local distributor inquiry');
 for(const override of [{enabled:false},{exclusions:['Bangladesh']}]){
  const matcher=compileRules(rules.map(r=>r.intent==='Distributor'?{...r,...override}:r));
  const brief='We are applying for a dealership in Bangladesh. Please explain the warranty and support policy.';
  for(const input of [letter,brief]){
   const result=routeIntent(matcher,input,{account:'12345',first:true,semanticIntent:'support',preferSemantic:true});
   assert.ok(!['Support','Distributor'].includes(result?.rule?.intent));
   assert.equal(semanticMode(matcher,input,Date.now(),{kind:'fallback'},true),'');
  }
 }
});
const adReply='Im interested to be a disitributor';
test('ad menu accepts one typo in distributor applications or a standalone selection',()=>{
 const ad=message=>simulate(rules,['Hi',message],{advertisement:true}).at(-1);
 const expected=ad('2');
 assert.equal(expected.intent,'Distributor');
 for(const message of [adReply,'I want to become a distibutor','Can I be a distrubutor?',
  'I would like to be a distrbiutor','DISITRIBUTOR!', 'distribtor']){
  const turn=ad(message);
  assert.equal(turn.intent,expected.intent,message);
  assert.equal(turn.reply,expected.reply,message);
  assert.equal(turn.state,'handoff');
  assert.equal(turn.fields[0].value,message);
 }
 assert.equal(ad(adReply+'. I forgot my camera password.').intent,'Support');
 assert.equal(ad(adReply+'. My camera is broken.').intent,'Support');
 for(const message of ['Im not interested to be a disitributor','I do not want to be a distibutor',
  'Do you have a disitributor in my area?', 'distribution','redistributor','distrbtor','maybe']){
  const turn=ad(message);
  assert.equal(turn.reason.kind,'ad_wait',message);
  assert.equal(turn.reply,'');
 }
 for(const message of [adReply,'disitributor']){
  const overridden=rules.map(r=>r.intent==='Distributor'?{...r,exclusions:['disitributor']}:r);
  assert.equal(simulate(overridden,['Hi',message],{advertisement:true}).at(-1).reason.kind,'ad_wait');
 }
});

for(const [source,brief] of [['standard',letter],['ad',adReply]]){
test(source+' linked-device queue sends the configured sales PDF once after Hi, retaining the original brief',async()=>{
 const clock=1800000000000,phone='123456789',sent=[];let active=[],calls=0;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:'12345',nativeSend:async(to,text,asset)=>{
  sent.push({text,asset});return {ok:true,id:'out'+sent.length};
 }}),getRules:()=>active,getPresentation:()=>({order:roles.map(([id])=>id)}),getIntentRecognition:()=>({enabled:true,priority:'ai',key:'test'}),intentFetchImpl:async()=>{calls++;throw Error('unexpected network');}});
 const send=async(id,text)=>{
  s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock,referral:source==='ad'&&id==='greeting'?{type:'ad'}:undefined}]);
  for(let i=0;i<80&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(s.idle());return s.conversation(phone).inbound.find(row=>row.id===id);
 };
 try{
  const doc=s.media.add('Catalogue.pdf','application/pdf',Buffer.from('%PDF-1.4'));
  active=rules.map(r=>r.intent==='Distributor'?{...r,completionMediaId:doc.id}:r);
  await send('greeting','Hi');assert.match(sent[0].text,source==='ad'?/2\. Become distributor\/dealer/:/2\. Distributor/);
  const row=await send('application',brief);
  assert.equal(row.state,'sent');assert.equal(row.body,brief);
  const trace=JSON.parse(row.decision_trace);assert.equal(trace.kind,'explicit_request');assert.equal(trace.intent,'Distributor');
  assert.equal(s.contactRow(phone).intent,'Distributor');assert.equal(s.contactRow(phone).paused,1);
  assert.equal(sent.length,2);assert.equal(sent[1].asset.name,'Catalogue.pdf');
  assert.ok(sent[1].text);assert.notEqual(sent[1].text,supportReplies.en);assert.equal(calls,0);
 }finally{s.close();}
});
}
