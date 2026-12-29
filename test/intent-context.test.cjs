'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules}=require('../src/rules.cjs');
const {routeIntent,routeImage,semanticMode}=require('../src/intent-menu.cjs');
const {runConversation}=require('../src/reception-tools.cjs');
const {MIN_SCORE,MIN_MARGIN,LEARNED_MIN}=require('../src/cloud-intent.cjs');
const {buyingRequest,faultReport,asksForPerson}=require('../src/intent-evidence.cjs');
const rules=['Purchase','Distributor','OEM/ODM','Support'].map((intent,i)=>({
 id:'r'+i,intent,mode:'contains',receptionMode:'quick',priority:10,keywords:[['buy'],['dealer'],['oem'],['support']][i],
 handoff:true,reply:intent,completion:intent,completionMediaId:i===0?'catalog-pdf':''
}));
const matcher=compileRules(rules);
const clock=1800000000000,opts={first:true,account:'test',clock};
const route=(text,options={},m=matcher)=>routeIntent(m,text,{...opts,...options});
const turn=(...messages)=>runConversation(matcher,messages,{clock}).at(-1);
test('standalone document requests keep the sales flow but identify what was requested',()=>{
 for(const text of ['Please share the product catalogue','请给我一份产品目录','ক্যাটালগ পাঠান','Por favor enviar catálogo']){
  const r=turn(text);assert.equal(r.intent,'Purchase');assert.equal(r.mediaId,'catalog-pdf');assert.equal(r.reason.recognizedIntent,'Catalog');
 }
 for(const text of ['Please send the catalogue and a price quote','Please send me the catalog. I want to buy 20 cameras.','I want to become a dealer and need a catalog','Please send the catalog and technical support']){
  assert.notEqual(turn(text).reason?.recognizedIntent,'Catalog',text);
 }
 assert.notEqual(turn('Do not send a catalog').reason?.recognizedIntent,'Catalog');
});
test('device failures need a device or a live menu with recent equipment context',()=>{
 for(const text of ['My recorder keeps restarting','My NVR will not boot','My camera does not record','The device is already bound to another user','আমার ক্যামেরা দেখতে পারছি না','我家的录像机无法回放','كاميرا لا تعمل','Kamera saya tidak bisa login']){
  const r=turn('Hello',text);assert.equal(r.intent,'Support',text);assert.equal(r.mediaId,'');
 }
 const background='Our NVR is installed in the warehouse',fault='It keeps restarting';
 const state=route(background).plan.state;
 assert.ok(state.equipmentUntil>clock);assert.ok(!JSON.stringify(state).includes('warehouse'));
 assert.equal(turn(background,fault).intent,'Support');
 for(const s of ["It won't turn on","I cannot view the live feed",'Still not recording','看不了回放'])assert.equal(turn(background,s).intent,'Support',s);
 for(const s of ['My printer keeps restarting','My order keeps showing an error','I have a problem with my invoice'])assert.notEqual(turn(background,s).intent,'Support',s);
 assert.notEqual(turn('Hello',fault).intent,'Support');
 assert.notEqual(turn(background,'A different subject',fault).intent,'Support');
 assert.notEqual(route(fault,{state,account:'other'}).rule.intent,'Support');
 assert.notEqual(route(fault,{state,clock:clock+600000}).rule.intent,'Support');
 assert.equal(route('2',{state}).rule.intent,'Distributor');
 assert.equal(routeImage(matcher,fault,{...opts,state}).rule.intent,'Support');
});
test('new fault evidence ignores hypothetical, resolved and unrelated problems',()=>{
 for(const s of ['If my camera fails to connect can you help?','My recorder keeps restarting, now fixed','My camera has no issues','We need a camera that does not record sound','My printer keeps restarting','Do you offer cameras that work with a DVR?','The cable has a problem','Does it support ONVIF?','The display keeps flickering every night']){
  assert.equal(faultReport(s),false,s);
 }
 const r=route('My camera keeps restarting');assert.equal(semanticMode(matcher,'My camera keeps restarting',clock,r.reason,true),'');
 assert.deepEqual([MIN_SCORE,LEARNED_MIN,MIN_MARGIN],[.76,.84,.10]);
});
test('clear equipment sourcing is distinct from accessories, partial specifications, and faults',()=>{
 for(const s of ['Looking for outdoor IP cameras','Can I get a wireless DVR?','Do you sell CCTV systems?','I need cameras for a house','I am looking for a security camera with remote viewing','ক্যামেরা নিতে চাই']){
  assert.equal(turn(s).intent,'Purchase',s);
 }
 for(const s of ['I am not looking for cameras','I need service for my NVR','Camera','I need a camera bag','Looking for an installer for my camera','I need help with a camera','I need a camera repair','I want to get my camera fixed','I am looking for your camera to get repaired','Can I get the DVR to connect?','I want to get a job installing cameras','I need to reset my camera','I need an app for my camera','I need a DVR but it will not boot']){
  assert.equal(buyingRequest(s),false,s);
 }
 assert.equal(turn('My camera stopped working. I am looking for a replacement').intent,'Support');
});
test('explicit agent requests hand off once with no attachment, including after the menu',()=>{
 for(const s of ['Can I talk with your sales team?','Please transfer me to an agent','I want to speak to a person','请转人工客服']){
  const r=turn('Hi',s);assert.equal(r.intent,'Human assistance',s);assert.equal(r.mediaId,'');assert.equal(r.state,'handoff');
  assert.equal(turn('Hi',s,'2').state,'paused');
 }
 for(const s of ['Someone was here','I do not want to speak to an agent','I already asked to speak to your manager','I need a job','Can you help me?','Do you have an agent in my town?']){
  assert.equal(asksForPerson(s),false,s);
 }
 assert.equal(turn('I want to become a distributor').intent,'Distributor');
});
test('project work requires sector and contractor or bidding evidence',()=>{
 for(const text of ['We are security systems integrators handling hotel projects','Our company is bidding for a CCTV tender','We install CCTV for large hotel projects','We are working on a video surveillance project']){
  const r=turn(text);assert.equal(r.intent,'Commercial inquiry',text);assert.equal(r.mediaId,'');
 }
 for(const text of ['Hotels and public tenders','I am looking for projects','I need a job working on CCTV projects','We are not bidding on any CCTV project','A CCTV camera on the project keeps restarting']){
  assert.notEqual(turn(text).intent,'Commercial inquiry',text);
 }
 assert.equal(turn('We are CCTV installers','We work on projects').intent,'Commercial inquiry');
});
test('fallback respects disabled, excluded, ambiguous, custom and out-of-menu rules',()=>{
 const text='My recorder keeps restarting',support=rules[3];
 for(const changed of [[{...support,enabled:false}],[{...support,exclusions:['restarting']}],[support,{...support,id:'other'}],[{...support,menu:false}]]){
  const m=compileRules([...rules.slice(0,3),...changed]);
  assert.notEqual(route(text,{},m)?.rule.intent,'Support');
 }
 const m=compileRules([...rules,{id:'custom',mode:'exact',keywords:[text],intent:'Custom repair',priority:20,reply:'Custom'}]);
 assert.equal(route(text,{},m).rule.id,'custom');
 const state=route('Hello',{advertisement:true}).plan.state;
 const r=route(text,{first:false,state});assert.equal(r.plan.handoff,true);assert.equal(r.plan.mediaId,'');assert.equal(r.rule.intent,'Technical support');
 assert.notEqual(route('Looking for new cameras',{first:false,state}).rule.intent,'Purchase');
 assert.equal(route('1',{first:false,state}).rule.intent,'Purchase');
});
