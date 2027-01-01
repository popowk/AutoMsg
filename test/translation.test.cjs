'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateTranslation,publicTranslation,activateTranslation,migrateTranslationConfig,translate,testTranslation}=require('../src/translation.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const {payload}=require('../src/notifications.cjs');
const cfg={enabled:true,region:'eastasia',key:'secret',enabledAt:1799999999999};
test('Azure Translator automatically detects language and requests simplified Chinese without exposing secrets',async()=>{
 assert.deepEqual(publicTranslation(validateTranslation(cfg)),{enabled:true,region:'eastasia',hasKey:true});
 assert.throws(()=>validateTranslation({enabled:true}),/密钥/);
 assert.deepEqual(validateTranslation({clear:true},cfg),{enabled:false,key:'',region:''});
 const result=await translate(cfg,'নমস্কার',async(url,options)=>{
  assert.equal(url,'https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=zh-Hans');
  assert.equal(options.redirect,'error');assert.equal(options.headers['Ocp-Apim-Subscription-Key'],'secret');assert.equal(options.headers['Ocp-Apim-Subscription-Region'],'eastasia');
  assert.deepEqual(JSON.parse(options.body),[{Text:'নমস্কার'}]);
  return Response.json([{detectedLanguage:{language:'bn'},translations:[{to:'zh-Hans',text:'您好'}]}]);
 });
 assert.deepEqual(result,{text:'您好',language:'bn'});
 assert.deepEqual(await translate(cfg,'你好',async()=>Response.json([{detectedLanguage:{language:'zh-Hans'},translations:[{to:'zh-Hans',text:'你好'}]}])),{text:'',language:'zh-Hans'});
 await assert.rejects(translate(cfg,'Hello',async()=>Response.json({}, {status:429})),/请求失败/);
 assert.equal((await testTranslation(cfg,async()=>Response.json([{translations:[{to:'zh-Hans',text:'翻译测试'}]}]))).ok,true);
});
test('webhook retains original message and adds Chinese separately for each format',()=>{
 const m={phone:'254712345678',name:'Customer',id:'one',body:'Price?',translation:'价格？',translation_language:'en',translation_state:'translated'};
 const json=payload(m,'json');assert.equal(json.message,'Price?');assert.equal(json.translation,'价格？');assert.equal(json.source_language,'en');assert.equal(json.translation_language,'zh-Hans');
 assert.match(payload(m,'feishu').content.text,/内容：Price\?\n中文译文：价格？/);
 assert.match(payload(m,'dingtalk').text.content,/中文译文：价格？/);
 assert.equal(payload({...m,translation:'',translation_state:'failed'},'json').message,'Price?');
 assert.match(payload({...m,translation:'',translation_state:'failed'},'dingtalk').text.content,/翻译失败/);
 const long=payload({...m,body:'Original '.repeat(1800),translation:'中文'.repeat(7000)},'dingtalk').text.content;assert.ok(Buffer.byteLength(long,'utf8')<=19000);assert.match(long,/客户：Customer/);assert.match(long,/内容：Original/);assert.match(long,/\n中文译文：/);
});
test('text and voice translation never change original rule input; webhook shares cached translation',async()=>{
 const clock=1800000000000,phone='254712345678',calls=[],notifications=[],sent=[],rules=[{id:'r',intent:'Purchase',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?'}];
 const speech={enabled:true,url:'https://speech.example/v1/audio/transcriptions',model:'whisper-test',key:'speech-key'},notice={enabled:true,url:'https://notify.example/hook',format:'json'};
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeDownload:async()=>({data:Buffer.from('audio'),mime:'audio/ogg',name:'voice.ogg'}),nativeSend:async(to,text)=>{sent.push(text);return {ok:true,id:'out'+sent.length};}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>rules,getSpeech:()=>speech,getNotification:()=>notice,getTranslation:()=>cfg,translationFetchImpl:async(url,opts)=>{
  calls.push(JSON.parse(opts.body)[0].Text);return Response.json([{detectedLanguage:{language:'en'},translations:[{to:'zh-Hans',text:'价格是多少'}]}]);
 },fetchImpl:async(url,opts)=>{if(url===speech.url)return Response.json({text:'Price for NVR'});if(url===notice.url){notifications.push(JSON.parse(opts.body));return Response.json({ok:true});}throw Error('unexpected');}});
 const push=async(m)=>{s.enqueue([{from:phone,name:'Customer',timestamp:clock,...m}]);for(let i=0;i<150&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  await push({id:'text',text:'Price for cameras'});
  const row=s.conversation(phone).inbound[0];assert.equal(row.body,'Price for cameras');assert.equal(row.translation,'价格是多少');assert.equal(sent[0],'Quantity?');assert.equal(notifications[0].message,row.body);assert.equal(notifications[0].translation,row.translation);
  await push({id:'voice',from:'254712345679',text:'',attachment:{provider:'native',kind:'audio',mime:'audio/ogg',name:'voice.ogg'}});
  const voice=s.conversation('254712345679').inbound[0];assert.equal(voice.body,'Price for NVR');assert.equal(voice.translation,'价格是多少');assert.equal(sent[1],'Quantity?');assert.equal(notifications[1].translation,voice.translation);assert.equal(notifications[1].recognition_status,'recognized');
  await push({id:'text',text:'Price for cameras'});assert.deepEqual(calls,['Price for cameras','Price for NVR']);assert.equal(notifications.length,2);
 }finally{s.close();}
});
test('translator outage keeps original text and webhook',async()=>{
 const clock=1800000000000,phone='254712345678',notice={enabled:true,url:'https://notify.example/hook',format:'json'},notices=[];
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async()=>({ok:true,id:'out'})};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getNotification:()=>notice,getTranslation:()=>cfg,translationFetchImpl:async()=>{throw Error('offline');},fetchImpl:async(url,opts)=>{notices.push(JSON.parse(opts.body));return Response.json({ok:true});}});
 try{s.enqueue([{id:'one',from:phone,name:'Customer',text:'Hello there',timestamp:clock}]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setTimeout(r,10));assert.equal(s.idle(),true);
 assert.equal(s.conversation(phone).inbound[0].body,'Hello there');assert.equal(s.conversation(phone).inbound[0].translation_state,'failed');assert.equal(notices[0].message,'Hello there');assert.equal(notices[0].translation_status,'failed');
 }finally{s.close();}
});

test('only post-activation messages are translated across reconnect recovery; older history and replay stay untouched',async()=>{
 const clock=1800000000000,enabledAt=clock+500,config={enabled:true,key:'secret',region:'eastasia',enabledAt},calls=[];
 const settings={kind:'native',enabled:false,phone:'12345'};
 const s=createReception({file:':memory:',now:()=>clock+1000,getSettings:()=>settings,getRules:()=>[],getTranslation:()=>config,translationFetchImpl:async(url,opts)=>{
  const text=JSON.parse(opts.body)[0].Text;calls.push(text);
  return Response.json([{detectedLanguage:{language:'en'},translations:[{to:'zh-Hans',text:'中文：'+text}]}]);
 }});
 const push=async(items)=>{s.enqueue(items);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  await push([
   {id:'before-open',from:'254700000001',name:'Old',text:'Old message',timestamp:clock-1},
   {id:'after-open',from:'254700000002',name:'New',text:'New message',timestamp:enabledAt},
   {id:'imported-new',from:'254700000003',name:'Recovered',text:'Recovered after reconnect',timestamp:enabledAt+1,history:true},
   {id:'imported-old',from:'254700000004',name:'History',text:'Old history message',timestamp:enabledAt-1,history:true}
  ]);
  assert.deepEqual(calls,['New message','Recovered after reconnect']);
  assert.equal(s.conversation('254700000001').inbound[0].translation,'');
  assert.equal(s.conversation('254700000002').inbound[0].translation,'中文：New message');
  assert.equal(s.conversation('254700000003').inbound[0].translation,'中文：Recovered after reconnect');
  assert.equal(s.conversation('254700000004').inbound[0].translation,'');
  // Replayed delivery of an older message cannot backfill it.
  await push([{id:'before-open',from:'254700000001',name:'Old',text:'Old message',timestamp:clock-1}]);
  assert.deepEqual(calls,['New message','Recovered after reconnect']);
 }finally{s.close();}
});
test('Azure retries one explicit transient response but does not retry authentication failures',async()=>{
 let attempts=0;
 const value=await translate(cfg,'Hello',async()=>{
  attempts++;if(attempts===1)return Response.json({error:'busy'},{status:503});
  return Response.json([{translations:[{to:'zh-Hans',text:'你好'}]}]);
 });
 assert.equal(value.text,'你好');assert.equal(attempts,2);
 attempts=0;await assert.rejects(translate(cfg,'Hello',async()=>{attempts++;return Response.json({error:'unauthorized'},{status:401});}),/请求失败/);assert.equal(attempts,1);
});

test('turning translation off while a request is in flight discards the result',async()=>{
 const clock=1800000000000;let active={enabled:true,key:'secret',region:'eastasia',enabledAt:clock-1},resolveFetch;
 const settings={kind:'native',enabled:false,phone:'12345'};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getTranslation:()=>active,translationFetchImpl:async()=>new Promise(resolve=>{resolveFetch=resolve;})});
 try{
  s.enqueue([{id:'disable-midflight',from:'254700000009',name:'Customer',text:'Hello',timestamp:clock}]);
  for(let i=0;i<50&&!resolveFetch;i++)await new Promise(r=>setImmediate(r));
  assert.equal(typeof resolveFetch,'function');
  active={enabled:false,key:'secret',region:'eastasia',enabledAt:0};
  resolveFetch(Response.json([{detectedLanguage:{language:'en'},translations:[{to:'zh-Hans',text:'你好'}]}]));
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  const row=s.conversation('254700000009').inbound[0];assert.equal(row.translation,'');assert.equal(row.translation_state,'disabled');
 }finally{s.close();}
});

test('translation activation starts a new window only on enable and legacy settings never backfill',()=>{
 const enabled=activateTranslation({enabled:true,key:'secret',region:'eastasia'},{},1000);
 assert.equal(enabled.enabledAt,1000);
 assert.equal(activateTranslation({enabled:true,key:'',region:''},enabled,2000).enabledAt,1000);
 const disabled=activateTranslation({enabled:false,key:'',region:''},enabled,2500);
 assert.equal(disabled.enabledAt,0);
 assert.equal(activateTranslation({enabled:true,key:'',region:''},disabled,3000).enabledAt,3000);
 assert.equal(migrateTranslationConfig({enabled:true,key:'secret'},4000).enabledAt,4000);
 assert.equal(migrateTranslationConfig({enabled:false,key:'secret'},4000).enabledAt,undefined);
 assert.equal(migrateTranslationConfig({enabled:true,key:'secret',enabledAt:2000},4000).enabledAt,2000);
});

test('manual translation retry is scoped to failed post-enable messages and does not replay a webhook or reply',async()=>{
 const clock=1800000000000,phone='254712345678',notices=[],calls=[];
 let fail=true,config={...cfg,enabledAt:clock-1000};
 const settings={kind:'native',enabled:false,phone:'12345'},notice={enabled:true,url:'https://notify.example/hook',format:'json'};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getTranslation:()=>config,getNotification:()=>notice,translationFetchImpl:async(url,opts)=>{
  calls.push(JSON.parse(opts.body)[0].Text);
  return fail?Response.json({}, {status:401}):Response.json([{translations:[{to:'zh-Hans',text:'你好'}]}]);
 },fetchImpl:async(url,opts)=>{notices.push(JSON.parse(opts.body));return Response.json({ok:true});}});
 try{
  s.enqueue([{id:'new',from:phone,name:'Customer',text:'Hello',timestamp:clock},{id:'old',from:phone,name:'Customer',text:'Old',timestamp:clock-2000,history:true}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);
  assert.equal(s.conversation(phone).inbound.find(m=>m.id==='new').translation_state,'failed');
  assert.deepEqual(calls,['Hello']);assert.equal(notices.length,1);
  await assert.rejects(s.retryTranslation('254712345679','new'),/仅支持/);
  await assert.rejects(s.retryTranslation(phone,'old'),/仅支持/);
  fail=false;assert.deepEqual(await s.retryTranslation(phone,'new'),{ok:true});
  const row=s.conversation(phone).inbound.find(m=>m.id==='new');
  assert.equal(row.body,'Hello');assert.equal(row.translation,'你好');assert.equal(row.reply,'');
  assert.deepEqual(calls,['Hello','Hello']);assert.equal(notices.length,1);
  await assert.rejects(s.retryTranslation(phone,'new'),/不能重新翻译/);
  config={...config,enabled:false};await assert.rejects(s.retryTranslation(phone,'new'),/请先启用/);
 }finally{s.close();}
});
test('queued translation checks authorization before upload and before network retry',async()=>{
 let allowed=true,attempts=0;
 await assert.rejects(translate(cfg,'Hello',async()=>{attempts++;allowed=false;return Response.json({}, {status:503});},{allowed:()=>allowed}),/取消/);
 assert.equal(attempts,1);
 await assert.rejects(translate(cfg,'Hello',async()=>{attempts++;throw Error('must not upload');},{allowed:()=>false}),/取消/);
 assert.equal(attempts,1);
});

test('slow Azure translations cannot block the webhook burst or cause duplicate notifications',async()=>{
 const clock=1800000000000,phone='254712345678',notices=[],pending=new Map();
 const settings={kind:'native',enabled:false,phone:'12345'},notice={enabled:true,url:'https://notify.example/hook',format:'json'};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getTranslation:()=>cfg,getNotification:()=>notice,translationNotificationWaitMs:30,
 translationFetchImpl:async(url,opts)=>new Promise(resolve=>{pending.set(JSON.parse(opts.body)[0].Text,resolve);}),
 fetchImpl:async(url,opts)=>{notices.push(JSON.parse(opts.body));return Response.json({ok:true});}});
 try{
  s.enqueue([{id:'slow1',from:phone,name:'Customer',text:'Hello one',timestamp:clock},{id:'slow2',from:phone,name:'Customer',text:'Hello two',timestamp:clock}]);
  for(let i=0;i<200&&notices.length<2;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(notices.length,2);assert.deepEqual(notices.map(n=>n.message),['Hello one','Hello two']);
  assert.ok(notices.every(n=>n.translation_status==='pending'&&!n.translation));
  assert.equal(pending.size,2);
  for(const resolve of pending.values())resolve(Response.json([{translations:[{to:'zh-Hans',text:'你好'}]}]));
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);assert.equal(notices.length,2);
  assert.ok(s.conversation(phone).inbound.every(m=>m.translation==='你好'&&m.translation_state==='translated'));
  assert.match(payload({body:'Hello',translation_state:'pending'},'dingtalk').text.content,/正在处理/);
 }finally{for(const resolve of pending.values())resolve(Response.json([{translations:[{to:'zh-Hans',text:'你好'}]}]));s.close();}
});

test('queued Azure tasks recheck shared cooldown after the first authentication rejection',async()=>{
 const {createCloudGuard}=require('../src/cloud-guard.cjs'),cloudGuard=createCloudGuard(),pending=[];
 const jobs=Array.from({length:8},(_,i)=>translate(cfg,'Message '+i,async()=>new Promise(resolve=>pending.push(resolve)),{cloudGuard}));
 const settled=Promise.allSettled(jobs);
 for(let i=0;i<100&&pending.length<3;i++)await new Promise(r=>setImmediate(r));
 assert.equal(pending.length,3);
 for(const resolve of pending)resolve(Response.json({}, {status:401}));
 const results=await settled;
 assert.ok(results.every(r=>r.status==='rejected'));
 assert.equal(pending.length,3);
 assert.equal(cloudGuard.summary('translation',cfg).started,3);
 assert.equal(cloudGuard.summary('translation',cfg).blocked,5);
});

test('explicit single-message translation permits old text and transcribed voice without backfill or duplicate notifications',async()=>{
 const clock=1800000000000,phone='254712345678',calls=[],notices=[],replies=[];
 const config={...cfg,enabledAt:clock-1000};
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(to,text)=>{replies.push(text);return {ok:true,id:'out'};}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getTranslation:()=>config,getNotification:()=>({enabled:true,url:'https://notify.example/hook',format:'json'}),translationFetchImpl:async(url,opts)=>{
  calls.push(JSON.parse(opts.body)[0].Text);return Response.json([{translations:[{to:'zh-Hans',text:'中文译文'}]}]);
 },fetchImpl:async(url,opts)=>{notices.push(JSON.parse(opts.body));return Response.json({ok:true});}});
 try{
  s.enqueue([{id:'old-text',from:phone,name:'Customer',text:'Old request',timestamp:clock-5000,history:true},{id:'old-voice',from:phone,name:'Customer',text:'Old voice transcript',timestamp:clock-4000,history:true,attachment:{kind:'audio',mime:'audio/ogg',name:'voice.ogg',provider:'native'}}]);
  assert.deepEqual(calls,[]);
  await assert.rejects(s.translateMessage('254712345679','old-text'),/没有可翻译/);
  await s.translateMessage(phone,'old-voice');
  assert.deepEqual(calls,['Old voice transcript']);
  const rows=s.conversation(phone).inbound;
  assert.equal(rows.find(m=>m.id==='old-voice').body,'Old voice transcript');
  assert.equal(rows.find(m=>m.id==='old-voice').translation,'中文译文');
  assert.equal(rows.find(m=>m.id==='old-text').translation,'');
  await assert.rejects(s.translateMessage(phone,'old-voice'),/不能重新翻译/);
  assert.deepEqual(notices,[]);assert.deepEqual(replies,[]);
  s.recover();assert.deepEqual(calls,['Old voice transcript']);
 }finally{s.close();}
});


test('disabling and re-enabling translation clears stale pending voice messages without backfilling old history',async()=>{
 let clock=1800000000000,config={...cfg,enabledAt:clock-1000};
 const phone='254700000025',calls=[];
 const settings={kind:'native',enabled:false,phone:'12345'};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getTranslation:()=>config,translationFetchImpl:async(url,opts)=>{
  calls.push(JSON.parse(opts.body)[0].Text);return Response.json([{translations:[{to:'zh-Hans',text:'中文'}]}]);
 }});
 const row=id=>s.conversation(phone).inbound.find(m=>m.id===id);
 try{
  s.enqueue([{id:'old-voice',from:phone,name:'Customer',text:'',timestamp:clock,history:true,attachment:{kind:'audio',mime:'audio/ogg',name:'voice.ogg',provider:'native'}}]);
  assert.equal(row('old-voice').translation_state,'pending');
  config={...config,enabled:false,enabledAt:0};s.resumeTranslations();
  assert.equal(row('old-voice').translation_state,'disabled');
  clock+=2000;config={...config,enabled:true,enabledAt:clock};s.resumeTranslations();
  assert.equal(row('old-voice').translation_state,'disabled');
  assert.deepEqual(calls,[]);
  s.enqueue([{id:'fresh',from:phone,name:'Customer',text:'Fresh request',timestamp:clock,history:true}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(row('fresh').translation_state,'translated');assert.deepEqual(calls,['Fresh request']);
  s.enqueue([{id:'queued-voice',from:phone,name:'Customer',text:'',timestamp:clock,history:true,attachment:{kind:'audio',mime:'audio/ogg',name:'voice.ogg',provider:'native'}}]);
  assert.equal(row('queued-voice').translation_state,'pending');
  clock+=2000;config={...config,enabledAt:clock};s.resumeTranslations();
  assert.equal(row('queued-voice').translation_state,'disabled');assert.deepEqual(calls,['Fresh request']);
 }finally{s.close();}
});


test('foreign transcript echoed by Azure is a failed translation even if mislabeled Chinese',async()=>{
 const text='सलाम अलाकुम भाइ, आपना देर इकतु छापूर पॉइजन छिलो';
 for(const language of ['hi','ne','bn','zh-Hans',''])await assert.rejects(translate(cfg,text,async()=>Response.json([{detectedLanguage:{language},translations:[{to:'zh-Hans',text}]}])),/未返回中文/);
 assert.deepEqual(await translate(cfg,text,async()=>Response.json([{detectedLanguage:{language:'zh-Hans'},translations:[{to:'zh-Hans',text:'您好'}]}])),{text:'您好',language:'zh-Hans'});
});

test('short chat greetings translate locally without consuming cloud quota or masking longer messages',async()=>{
 let calls=0;
 const fake=async()=>{calls++;return Response.json([{detectedLanguage:{language:'en'},translations:[{to:'zh-Hans',text:'航空'}]}]);};
 const cloudGuard={run:()=>assert.fail('local greeting reached cloud guard')};
 for(const t of ['Helo!','HLW','Hlo ?','Ｈｌｗ。','  hlw！  ']){
  assert.deepEqual(await translate(cfg,t,fake,{cloudGuard}),{text:'你好',language:''});
 }
 await assert.rejects(translate(cfg,'Hlw',fake,{allowed:()=>false,cloudGuard}),/取消/);
 await assert.rejects(translate({...cfg,enabled:false},'Hlo',fake),/不可用/);
 assert.equal(calls,0);
 for(const t of ['Helo landing pad','Hlw, need help','HLO-401'])await translate(cfg,t,fake);
 assert.equal(calls,3);
});
