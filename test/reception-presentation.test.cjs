'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateRules,compileRules}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs');
const {simulate}=require('../src/reception-tools.cjs');
const {validatePresentation}=require('../src/reception-presentation.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const clock=Date.parse('2026-12-16T03:30:00Z'),account='12345';
const rules=validateRules([
 {id:'buy',intent:'Purchase',mode:'contains',priority:30,keywords:['common','quote'],reply:'Sales.'},
 {id:'technical',intent:'Support',mode:'contains',priority:10,keywords:['common','broken'],reply:'Support',locales:{bn:{label:'প্রযুক্তিগত সহায়তা'}}},
 {id:'catalog',intent:'Catalog',mode:'contains',priority:20,keywords:['catalogue'],reply:'Product PDF.',menu:false},
 {id:'legacy-welcome',intent:'Welcome',mode:'welcome',priority:10,keywords:[],reply:'Legacy greeting.'}
]);
const settings=validatePresentation({order:['technical','buy'],locales:{en:{welcome:'Welcome to the team!',prompt:'Please pick a number.',email:'Write to us at info@jovision.com.',shipping:'We will confirm the delivery estimate.',technical_parameters:'Support will look up the specification.',local_known:'We will check for a local distributor.'},bn:{welcome:'নতুন শুভেচ্ছা',prompt:'নম্বর দিয়ে উত্তর দিন।'}}},rules);
const opts={account,clock};
test('directory order changes independently of matching priority, restores built-in defaults, and preserves prior menu numbering',()=>{
 const legacy=compileRules(rules),current=compileRules(rules,settings);
 const old=routeIntent(legacy,'Hello',{...opts,first:true}).plan;
 assert.match(old.reply,/Legacy greeting\.[\s\S]*1\. Purchase/);
 const next=routeIntent(current,'Hello',{...opts,first:true}).plan;
 assert.match(next.reply,/Welcome to the team![\s\S]*1\. Support\n2\. Purchase[\s\S]*Please pick a number/);
 assert.doesNotMatch(next.reply,/Product PDF|Catalog/);
 assert.equal(routeIntent(current,'common',{...opts,first:true}).rule.id,'buy');
 assert.equal(routeIntent(current,'1',{...opts,state:old.state}).rule.id,'buy');
 assert.equal(routeIntent(current,'1',{...opts,state:next.state}).rule.id,'technical');
 const translated=routeIntent(current,'ভাই বাংলাতে বলেন',{...opts,state:old.state}).plan;
 assert.deepEqual(translated.state.menu.map(x=>x.id),['buy','technical']);
 assert.match(translated.reply,/নতুন শুভেচ্ছা[\s\S]*2\. প্রযুক্তিগত সহায়তা/);
 assert.equal(routeIntent(current,'catalogue',{...opts,first:true}).rule.id,'catalog');
});
test('custom FAQ copy changes the matched reply without changing handoff or treating mixed inquiries as facts',()=>{
 const [email,shipping,technical,location]=['Email','What is the shipping cost?','What is the night vision range?','Where is your importer location In Kathmandu nepal ?'].map(message=>simulate(rules,[message],{clock,presentation:settings})[0]);
 assert.equal(email.reply,settings.locales.en.email);assert.equal(email.state,'answered');
 assert.equal(shipping.reply,settings.locales.en.shipping);assert.equal(shipping.state,'handoff');
 assert.equal(technical.reply,settings.locales.en.technical_parameters);assert.equal(technical.state,'handoff');
 assert.equal(location.reply,settings.locales.en.local_known);assert.equal(location.state,'handoff');
 assert.equal(simulate(rules,['My email is demo@local.test'],{clock,presentation:settings})[0].reason?.kind,'directory');
});
test('connected reception picks up updated settings without restarting and keeps an existing menu number stable',async()=>{
 const calls=[];let presentation=null;
 const s=createReception({file:':memory:',getRules:()=>rules,getPresentation:()=>presentation,now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(_,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}})});
 const put=async(id,from,text)=>{
  s.enqueue([{id,from,text,name:'Synthetic',timestamp:clock}]);
  for(let i=0;i<150&&!s.idle();i++)await new Promise(r=>setTimeout(r,3));
  assert.equal(s.idle(),true);
 };
 try{
  await put('old','123456789','Hello');presentation=settings;
  await put('new','223456789','Hello');await put('choose','123456789','1');await put('faq','323456789','Email');
  assert.match(calls[0],/1\. Purchase/);assert.match(calls[1],/1\. Support/);
  assert.equal(calls[2],'Sales.');assert.equal(calls[3],settings.locales.en.email);
 }finally{s.close();}
});
test('invalid locales, duplicate ordering, unknown fields and oversize copy are rejected; deleted IDs are ignored',()=>{
 assert.deepEqual(validatePresentation({order:['deleted','buy'],locales:{en:{prompt:'   '}}},rules),{order:['buy'],locales:{}});
 for(const input of [{order:['buy','buy']},{locales:{xx:{email:'x'}}},{locales:{en:{made_up:'x'}}},{locales:{en:{prompt:'x'.repeat(1001)}}}])assert.throws(()=>validatePresentation(input,rules),/无效/);
});
