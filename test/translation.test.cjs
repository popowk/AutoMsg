'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateTranslation,publicTranslation,translate,testTranslation}=require('../src/translation.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const {payload}=require('../src/notifications.cjs');
const cfg={enabled:true,region:'eastasia',key:'secret'};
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
test('translator outage keeps original text and webhook, while manual takeover still permits translation',async()=>{
 const clock=1800000000000,phone='254712345678',notice={enabled:true,url:'https://notify.example/hook',format:'json'},notices=[];
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async()=>({ok:true,id:'out'})};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>[],getNotification:()=>notice,getTranslation:()=>cfg,translationFetchImpl:async()=>{throw Error('offline');},fetchImpl:async(url,opts)=>{notices.push(JSON.parse(opts.body));return Response.json({ok:true});}});
 try{s.enqueue([{id:'one',from:phone,name:'Customer',text:'Hello there',timestamp:clock}]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);
 assert.equal(s.conversation(phone).inbound[0].body,'Hello there');assert.equal(s.conversation(phone).inbound[0].translation_state,'failed');assert.equal(notices[0].message,'Hello there');assert.equal(notices[0].translation_status,'failed');
 }finally{s.close();}
});
