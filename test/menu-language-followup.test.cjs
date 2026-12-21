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

test('short quotation and conversation pleasantries differ from detailed sales and recorder support',()=>{
 const {quickSalesReply,supportReplies}=require('../src/sales-templates.js');
 const pdf='01234567-89ab-cdef-0123-456789abcdef';
 const m=compileRules(validateRules([
  {id:'buy',intent:'Purchase',priority:20,mode:'contains',receptionMode:'quick',keywords:['quotation','buy'],reply:quickSalesReply('en'),completion:quickSalesReply('en',true),completionMediaId:pdf,handoff:true},
  {id:'help',intent:'Support',priority:10,mode:'contains',receptionMode:'quick',keywords:['password','technical support'],reply:supportReplies.en}
 ]));
 const opts={clock,account};
 const state=routeIntent(m,'Hi',{...opts,first:true}).plan.state;
 assert.equal(routeIntent(m,'How are you doing!?',{...opts,state}).plan.reply,'');
 const quote=routeIntent(m,'I need quotation',{...opts,state});
 assert.equal(quote.plan.reply,quickSalesReply('en',true));assert.equal(quote.plan.mediaId,pdf);
 const brief=['We are preparing a large-scale CCTV procurement project for several facilities and would like technical recommendations and a quotation directly from the manufacturer.','1. IP CCTV cameras: 400 units','2. Recording server','3. PoE switches'].join('\n');
 assert.equal(routeIntent(m,brief,{...opts,state}).plan.reply,quickSalesReply('en'));
 for(const input of ['I forgot the password for my XVR recorder. Please help me regain access.','I cannot access my NVR and would like a quotation']) {
  const result=routeIntent(m,input,{...opts,state,semanticIntent:'purchase',preferSemantic:true});
  assert.equal(result.rule.intent,'Support');assert.equal(result.plan.reply,supportReplies.en);assert.equal(result.plan.mediaId,'');
 }
 const obscure=routeIntent(m,'Les images figent dès que je quitte mon domicile.',{...opts,state,semanticIntent:'support'});
 assert.equal(obscure.reason.kind,'cloud_intent');assert.equal(obscure.rule.intent,'Support');
 assert.equal(routeIntent(m,'I need quotation',{...opts,state,semanticIntent:'support'}).rule.intent,'Purchase');
});

test('with semantic routing enabled, an unresolved menu follow-up can reach support without another menu',async()=>{
 const {SAMPLES}=require('../src/cloud-intent.cjs');
 const lookup=new Map(Object.entries(SAMPLES).flatMap(([,rows],i)=>rows.map(x=>[x,i])));
 const supportIndex=Object.keys(SAMPLES).indexOf('support'),calls=[],inputs=[];
 const settings={enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}};
 const config={enabled:true,key:'mock-only'},configured=validateRules([{id:'sales',intent:'Purchase',priority:20,mode:'contains',keywords:['quote'],reply:'Sales'},{id:'help',intent:'Support',priority:10,mode:'contains',receptionMode:'quick',keywords:['password'],reply:'Official support.'}]);
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>configured,getIntentRecognition:()=>config,intentFetchImpl:async(url,opts)=>{
  const batch=JSON.parse(opts.body).input;inputs.push(...batch);
  return Response.json({data:batch.map((x,index)=>({index,embedding:Array.from({length:1024},(_,j)=>j===(lookup.get(x)??supportIndex)?1:0)}))});
 }});
 try{
  for(const [i,text] of ['Hi','How are you doing!?','Les images figent dès que je quitte mon domicile.'].entries()){
   s.enqueue([{id:'menu'+i,from:'9779800000000',name:'Synthetic',text,timestamp:clock}]);
   for(let k=0;k<200&&!s.idle();k++)await new Promise(r=>setTimeout(r,2));
   assert.equal(s.idle(),true);
   if(i===1)assert.equal(inputs.length,0);
  }
  assert.equal(calls.length,2);assert.match(calls[0],/Purchase/);assert.equal(calls[1],'Official support.');
  assert.ok(inputs.includes('Les images figent dès que je quitte mon domicile.'));
 }finally{s.close();}
});

test('the first consecutive plain-text burst gets one reply even if neither message is a canned greeting',async()=>{
 const calls=[],phone='9779800000000',other='9779800000001';
 const s=createReception({file:':memory:',now:()=>clock,burstDelayMs:65,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const put=(id,from,text)=>s.enqueue([{id,from,text,name:'Synthetic',timestamp:clock}]);
 const settle=async()=>{for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setTimeout(r,5));assert.equal(s.idle(),true);};
 try{
  put('open-1',phone,'Is anyone around at the moment?');
  put('open-2',phone,'Just checking whether anyone is there.');
  put('other-1',other,'Is anyone around at the moment?');
  put('other-2',other,'My recorder is broken.');
  await new Promise(r=>setTimeout(r,100));await settle();
  const count=number=>calls.filter(c=>c.to===number).length;
  assert.equal(count(phone),1);
  assert.equal(count(other),1);assert.equal(calls.find(c=>c.to===other).text,'Support reply.');
  const originals=s.recentMessages().filter(m=>m.phone===phone);
  assert.ok(originals.some(m=>m.body==='Is anyone around at the moment?'));
  assert.ok(originals.some(m=>m.body==='Just checking whether anyone is there.'&&m.state==='grouped'));
  put('open-3',phone,'Just letting you know I am still around.');
  await settle();assert.equal(count(phone),1);
  put('open-4',phone,'My recorder is broken.');
  await settle();assert.equal(count(phone),2);assert.equal(calls.at(-1).text,'Support reply.');
 }finally{s.close();}
});

const bilingual=validateRules([
 {id:'purchase',intent:'Purchase',priority:20,mode:'contains',keywords:['quotation','devis','cotización'],reply:'Sales in English.',locales:{bn:{label:'পণ্য ক্রয়',reply:'বাংলায় বিক্রয় উত্তর।'},fr:{label:'Achat',reply:'Réponse commerciale.'},es:{label:'Compra',reply:'Respuesta comercial.'}}},
 {id:'support',intent:'Support',priority:10,mode:'contains',keywords:['broken','মেরামত'],reply:'English support.',locales:{bn:{label:'প্রযুক্তিগত সহায়তা',reply:'বাংলায় প্রযুক্তিগত সহায়তা।'},ar:{label:'دعم فني',reply:'دعم فني بالعربية.'}}}
]);

test('explicit Bangla after English translates the same menu once and persists for numeric and short follow-ups',async()=>{
 const calls=[],phone='8801700000001';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(_,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>bilingual});
 const put=async(id,text)=>{
  s.enqueue([{id,from:phone,name:'Synthetic',text,timestamp:clock}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setTimeout(r,3));
  assert.equal(s.idle(),true);
 };
 try{
  await put('one','Hello');
  await put('two','ভাই বাংলাতে বলেন');
  await put('three','Can you speak Bangla?');
  await put('four','OK');
  await put('five','Hello');
  assert.equal(calls.length,2);
  assert.match(calls[0],/1\. Purchase/);
  assert.match(calls[1],/1\. পণ্য ক্রয়\n2\. প্রযুক্তিগত সহায়তা/);
  await put('six','২');
  assert.equal(calls[2],'বাংলায় প্রযুক্তিগত সহায়তা।');
 }finally{s.close();}
});

test('a later French or Spanish request routes business directly, and a plain language change keeps the selected numbering',()=>{
 const m=compileRules(bilingual),opts={account,clock};
 const state=routeIntent(m,'Hello',{...opts,first:true}).plan.state;
 for(const [input,lang,reply] of [['Bonjour, je voudrais un devis','fr','Réponse commerciale.'],['Necesito una cotización','es','Respuesta comercial.']]){
  const result=routeIntent(m,input,{...opts,state});assert.equal(result.plan.reply,reply);
  assert.equal(require('../src/intent-menu.cjs').language(input),lang);
 }
 assert.equal(routeIntent(m,'প্রযুক্তিগত সহায়তা',{...opts,state}).plan.reply,'বাংলায় প্রযুক্তিগত সহায়তা।');
 const changed=routeIntent(m,'Por favor, responde en español',{...opts,state});
 assert.equal(changed.plan.state.lang,'es');
 assert.deepEqual(changed.plan.state.menu.map(x=>x.id),state.menu.map(x=>x.id));
 assert.equal(routeIntent(m,'1',{...opts,state:changed.plan.state}).plan.reply,'Respuesta comercial.');
 assert.equal(routeIntent(m,'ممكن إصلاح الكاميرا؟',{...opts,state}).plan.reply,'دعم فني بالعربية.');
});

test('opening greeting plus requested Bangla merges to one Bangla menu; latest non-greeting language survives neutral selection',async()=>{
 const calls=[],first='8801700000002',second='8801700000003';
 const s=createReception({file:':memory:',now:()=>clock,burstDelayMs:50,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}}),getRules:()=>bilingual});
 const put=(id,from,text)=>s.enqueue([{id,from,name:'Synthetic',text,timestamp:clock}]);
 const wait=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setTimeout(r,6));assert.equal(s.idle(),true);};
 try{
  put('b1',first,'Hello');put('b2',first,'ভাই বাংলাতে বলেন');
  await new Promise(r=>setTimeout(r,85));await wait();
  assert.equal(calls.length,1);assert.match(calls[0].text,/পণ্য ক্রয়/);
  put('p1',second,'Hello');await new Promise(r=>setTimeout(r,85));await wait();
  put('p2',second,'আমি পরে বিস্তারিত জানাব');await wait();
  assert.equal(calls.length,2);
  put('p3',second,'2');await wait();
  assert.equal(calls.at(-1).text,'বাংলায় প্রযুক্তিগত সহায়তা।');
 }finally{s.close();}
});

test('a localization request during data collection does not consume the requested product field',()=>{
 const m=compileRules(validateRules([{id:'buy',intent:'Purchase',priority:10,mode:'contains',keywords:['quotation'],reply:'Sales',steps:[{field:'Product',type:'text',question:'Which product?'},{field:'Quantity',type:'number',question:'How many?'}],locales:{bn:{steps:[{field:'Product',question:'কোন পণ্য?'},{field:'Quantity',question:'কতটি?'}]}}}]));
 const opts={account,clock};
 const start=routeIntent(m,'quotation',{...opts,first:true}).plan.state;
 const switched=routeIntent(m,'ভাই বাংলাতে বলেন',{...opts,state:start}).plan;
 assert.equal(switched.reply,'কোন পণ্য?');assert.equal(switched.state.lang,'bn');
 assert.equal(switched.state.index,start.index);assert.deepEqual(switched.state.fields,[]);
 const next=routeIntent(m,'CCTV camera',{...opts,state:switched.state}).plan;
 assert.equal(next.reply,'কতটি?');
});

test('language switch requests cover all supported reply locales without swallowing mixed business text',()=>{
 const {requestedLanguage}=require('../src/intent-menu.cjs');
 for(const [input,lang] of [['English please','en'],['请用中文回复','zh'],['Tolong balas dalam Bahasa Melayu','ms'],['tolong jawab dalam bahasa indonesia','id'],['Vui lòng trả lời bằng tiếng Việt','vi'],['Responda en español','es'],['Répondez en français','fr'],['Fale em português','pt'],['رد بالعربية','ar'],['ভাই বাংলাতে বলেন','bn'],['कृपया नेपालीमा जवाफ दिनुहोस्','ne']])
  assert.equal(requestedLanguage(input),lang,input);
 assert.equal(requestedLanguage('Could you reply in English about my broken camera?'),'');
 assert.equal(requestedLanguage('Hello\nPlease reply in Bangla'),'bn');
 assert.equal(requestedLanguage('Reply in Bangla\nPlease send a quote'),'');
});

test('ambiguous Helo opens an English ad menu and English dealer requests correct stale Malay',()=>{
 const {language,requestedLanguage}=require('../src/intent-menu.cjs');
 const {quickSalesReply}=require('../src/sales-templates.js');
 const pdf='01234567-89ab-cdef-0123-456789abcdef';
 const m=compileRules(validateRules(['Purchase','Distributor'].map((intent,i)=>({id:'sales'+i,intent,priority:20-i,mode:'contains',keywords:[i?'distributor':'buy'],receptionMode:'quick',reply:'Sales',completion:quickSalesReply('en',true),completionMediaId:pdf,locales:{ms:{completion:'Malay reply'}},handoff:true}))));
 const start=routeIntent(m,'Helo',{first:true,advertisement:true,clock,account});
 assert.equal(start.plan.state.lang,'en');assert.match(start.plan.reply,/distributor/i);
 const next=routeIntent(m,'I like to be your distributor in my area',{clock,account,previousLanguage:'ms',state:{...start.plan.state,lang:'ms'}});
 assert.equal(next.rule.intent,'Distributor');assert.equal(next.plan.reply,quickSalesReply('en',true));assert.equal(next.plan.mediaId,pdf);
 assert.equal(language('Helo','ms'),'ms');assert.equal(language('Helo, saya mahu menjadi pengedar','en'),'ms');
 assert.equal(requestedLanguage('Please can you use English to chatting with me please?'),'en');
 assert.equal(language('I installed CCTV cameras for a shop','ms'),'en');
});
