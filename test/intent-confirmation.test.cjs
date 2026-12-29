'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {simulate}=require('../src/reception-tools.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const rules=['Purchase','Distributor','OEM/ODM','Support'].map((intent,i)=>({
 id:'rule'+i,intent,mode:'contains',receptionMode:'quick',priority:10,
 keywords:[['buy'],['distributor'],['oem'],['support']][i],handoff:true,reply:intent,completion:intent
}));
const report='রিস্টার্ট দেওয়ার পরেও  ক্যামেরা কানেক্ট হচ্ছে না';
const lookup='Hi, do you have official distribution channel in Nepal. Thank You.';
function fixture(t,auto=true){
 const sent=[],phone='123456789',clock=1800000000000;
 const account={enabled:true,kind:'native',phone:'12345',nativeSend:async(to,text,asset)=>{
  sent.push({text,asset});return {ok:true,id:'out'+sent.length};
 }};
 let active=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>account,getRules:()=>active});
 t.after(()=>s.close());
 const pdf=s.media.add('Catalogue.pdf','application/pdf',Buffer.from('%PDF-1.4'));
 active=rules.map(r=>({...r,handoff:auto,completionMediaId:r.intent==='Support'?'':pdf.id}));
 let i=0;
 async function send(...texts){
  const rows=texts.map(text=>({id:'m'+(++i),from:phone,name:'Customer',text,timestamp:clock}));
  s.enqueue(rows);
  for(let j=0;j<150&&!s.idle();j++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(s.idle());return s.conversation(phone).inbound.find(row=>row.id===rows[0].id);
 }
 return {sent,s,phone,send};
}
test('hold sales material and ignore numbers queued before the clarification',async t=>{
 const {sent,send,s,phone}=fixture(t);
 await send('Hi');
 const row=await send(report,'01700000000','2','3');
 assert.equal(JSON.parse(row.decision_trace).kind,'intent_confirmation');
 assert.equal(sent.length,2);assert.ok(!sent[1].asset);
 assert.match(sent[1].text,/প্রযুক্তিগত/);assert.match(sent[1].text,/পরিবেশক/);
 assert.doesNotMatch(sent[1].text,/OEM/);
 await send('Ok');await send('01700000000');assert.equal(sent.length,2);
 assert.equal((await send('১')).intent,'Support');
 assert.equal(sent.length,3);assert.ok(!sent[2].asset);
 assert.equal(s.contactRow(phone).paused,1);
});
test('confirmed second option sends only the selected attachment',async t=>{
 const {sent,send}=fixture(t);
 await send('Hi');await send(report,'3');
 assert.match(sent[1].text,/OEM/);
 assert.equal((await send('2')).intent,'OEM/ODM');
 assert.equal(sent[2].asset.name,'Catalogue.pdf');
});
test('unclear answer hands off once and manual takeover remains authoritative',async t=>{
 for(const manual of [false,true]){
  const {sent,s,phone,send}=fixture(t);
  await send('buy','I want to become a distributor');
  assert.equal(sent.length,1);assert.ok(!sent[0].asset);
  if(manual)s.pause(phone,true);
  await send('Something else please');
  assert.equal(s.contactRow(phone).paused,1);
  assert.equal((await send('2')).state,'paused');assert.equal(sent.length,manual?1:2);
  assert.ok(!sent.at(-1).asset);
 }
});
test('separate unpaused turns confirm only a change of business',async t=>{
 const {send}=fixture(t,false);
 await send('technical support');
 assert.equal(JSON.parse((await send('I want to become a distributor')).decision_trace).kind,'intent_confirmation');
 const rows=simulate(rules.map(r=>({...r,handoff:false})),['technical support','buy','2']);
 assert.equal(rows[1].reason.kind,'intent_confirmation');assert.equal(rows[2].intent,'Purchase');
});
test('existing channel lookup preserves Nepal and never claims a local partner',async t=>{
 const {send,s,phone,sent}=fixture(t);
 const row=await send(lookup);
 assert.equal(row.intent,'Local distributor inquiry');
 assert.match(sent[0].text,/check for a suitable distributor/);assert.ok(!sent[0].asset);
 assert.match(s.summary().contacts[0].fields,/Nepal/);
 assert.equal(s.contactRow(phone).paused,1);
 await s.manualReply(phone,'Yes，Are you looking to make a purchase?','channel-manual-reply-001');
 assert.equal((await send('Yes')).state,'paused');
 assert.equal(s.contactRow(phone).intent,'Local distributor inquiry');
 assert.equal(sent.length,2);
 assert.equal(simulate(rules,['I want to become an official distributor in Nepal'])[0].intent,'Distributor');
});
const background='we are working CCTV system more than 10 years, In Georgia.';
const projects='we are working for projects.';
const sectors='Tender, Hotels, government projects.';
test('CCTV contractor introduction and project context get one sales question, no repeated menu or PDF',async t=>{
 const {s,phone,sent,send}=fixture(t);
 await send('Hello');await send('Hello');
 const intro=await send(background);
 assert.equal(JSON.parse(intro.decision_trace).kind,'contractor_intro');
 assert.match(sent[1].text,/specifications/);
 await send(projects);await send(sectors);
 assert.equal(s.contactRow(phone).intent,'Commercial inquiry');
 assert.equal(s.pendingSummary().pendingGroups.sales,1);
 assert.equal(sent.length,2);assert.ok(!sent[1].asset);
 assert.ok(s.conversation(phone).inbound.some(row=>row.body===sectors));
 await s.manualReply(phone,'This is the Marketing Department. For product inquiries, please provide a brief description of your requirements, and I will connect you with the regional sales manager.','project-manual-001');
 assert.equal(s.pendingSummary().pending,0);
 assert.equal((await send('Thanks')).state,'paused');assert.equal(sent.length,3);
});
test('industry context never overrides concrete needs or turns generic projects into sales',()=>{
 const one=simulate(rules,[[background,projects,sectors].join(' ')])[0];
 assert.equal(one.state,'handoff');assert.match(one.reply,/equipment list/);
 for(const [text,intent] of [['I want to become a distributor','Distributor'],['I forgot my password','Support'],['1','Purchase']]){
  const rows=simulate(rules,['Hello',background,text]);assert.equal(rows[2].intent,intent);
 }
 assert.notEqual(simulate(rules,['Hello',sectors])[1].intent,'Commercial inquiry');
 assert.notEqual(simulate(rules,['Hello','My CCTV stopped working after 10 years.'])[1].reason?.kind,'contractor_intro');
});

test('locked category does not invent history or suppress confirmation across actual turns',async t=>{
 const {send,s,phone,sent}=fixture(t,false);
 await send('Hi');s.classifyCustomer(phone,'OEM/ODM',true);
 const initial=await send('technical support');
 assert.equal(initial.intent,'Support');assert.equal(s.contactRow(phone).intent,'OEM/ODM');
 const next=await send('I want to become a distributor');
 assert.equal(JSON.parse(next.decision_trace).kind,'intent_confirmation');
 assert.match(sent.at(-1).text,/distributor/i);assert.doesNotMatch(sent.at(-1).text,/OEM/);
 assert.equal((await send('2')).intent,'Distributor');
 assert.equal(s.contactRow(phone).intent,'OEM/ODM');assert.equal(s.contactRow(phone).intent_manual,1);
});
test('locked category still checks queued conflicting requests and stops after manual takeover',async t=>{
 const {send,s,phone,sent}=fixture(t);
 await send('Hello');s.classifyCustomer(phone,'Purchase',true);
 const row=await send(report,'2');
 assert.equal(JSON.parse(row.decision_trace).kind,'intent_confirmation');assert.ok(!sent.at(-1).asset);
 s.pause(phone,true);assert.equal((await send('1')).state,'paused');
 assert.equal(s.contactRow(phone).intent,'Purchase');assert.equal(sent.length,2);
});
