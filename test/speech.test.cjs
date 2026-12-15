'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateSpeech,publicSpeech,audioAsset,transcribe,testSpeech,createSpeechLimiter}=require('../src/speech.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const endpoint='https://speech.example/v1/audio/transcriptions',cfg={enabled:true,url:endpoint,model:'whisper-test',key:'test-key'};
const audio={data:Buffer.from('test fixture'),mime:'audio/ogg',name:'voice.ogg'};
test('speech settings require explicit endpoint and model and never expose or forward old key to a new endpoint',()=>{
 assert.equal(validateSpeech(cfg).key,'test-key');
 assert.equal(publicSpeech(cfg).hasKey,true);assert.equal(publicSpeech(cfg).key,undefined);
 assert.equal(validateSpeech({enabled:true,url:endpoint,model:'new'},cfg).key,'test-key');
 assert.equal(validateSpeech({enabled:true,url:'https://other.example/audio/transcriptions',model:'new'},cfg).key,'');
 assert.equal(validateSpeech({enabled:false,clear:true},cfg).enabled,false);
 assert.throws(()=>validateSpeech({...cfg,url:'http://remote.example/audio/transcriptions'}));
 assert.throws(()=>validateSpeech({...cfg,url:'https://speech.example/audio/transcriptions?token=secret'}));
 assert.equal(validateSpeech({...cfg,url:'http://127.0.0.1:8000/v1/audio/transcriptions'}).enabled,true);
 assert.ok(audioAsset(JSON.stringify({mime:'audio/ogg; codecs=opus'})));
 assert.equal(audioAsset(JSON.stringify({mime:'image/jpeg'})),null);
});
test('transcription uses multipart upload, rejects redirects, and refuses empty transcripts',async()=>{
 const text=await transcribe(cfg,audio,async(url,opts)=>{
  assert.equal(url,endpoint);assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer test-key');assert.equal(opts.body.get('model'),'whisper-test');
  assert.equal(opts.body.get('file').name,'voice.ogg');assert.equal(await opts.body.get('file').text(),'test fixture');
  return Response.json({text:'  Price list please  '});
 });
 assert.equal(text,'Price list please');
 await assert.rejects(transcribe(cfg,audio,async()=>Response.json({text:' '})),/有效语音/);
 await assert.rejects(transcribe(cfg,{...audio,mime:'image/jpeg'},async()=>{throw Error('must not upload');}),/不支持/);
});
const clock=1800000000000,phone='123456789',message={id:'voice-1',from:phone,name:'Customer',text:'',timestamp:clock,attachment:{provider:'native',kind:'audio',mime:'audio/ogg',name:'voice.ogg'}};
async function settle(s){for(let i=0;i<100&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));assert.equal(s.idle(),true);}
function setup({speech=()=>cfg,transcript='Price list',download=async()=>audio,notify=false,isDraining=()=>false,recognitionResponse}={}){
 const calls={recognition:0,replies:[],notifications:[]};
 const settings={kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeDownload:download,nativeSend:async(to,text)=>{calls.replies.push({to,text});return {ok:true,id:'out-'+calls.replies.length};}};
 const s=createReception({file:':memory:',now:()=>clock,isDraining,getSettings:()=>settings,getSpeech:speech,getRules:()=>[{id:'r',intent:'price',priority:1,mode:'contains',keywords:['price'],reply:'How many?'}],getNotification:()=>notify?{enabled:true,url:'https://notify.example/hook',format:'json'}:null,fetchImpl:async(url,opts)=>{
  if(url===endpoint){calls.recognition++;if(recognitionResponse)return recognitionResponse(opts);if(transcript===null)throw Error('offline');return Response.json({text:transcript});}
  if(url==='https://notify.example/hook'){calls.notifications.push(JSON.parse(opts.body));return Response.json({ok:true});}
  throw Error('unexpected fetch');
 }});
 return {s,calls};
}
test('voice is persisted before intent reply, notification includes transcript, replay is deduplicated',async()=>{
 const {s,calls}=setup({notify:true});
 try{s.enqueue([message,message]);await settle(s);
 const m=s.conversation(phone).inbound[0];assert.equal(m.body,'Price list');assert.equal(m.state,'sent');assert.equal(m.reply,'How many?');assert.ok(m.attachment);
 assert.equal(calls.recognition,1);assert.deepEqual(calls.replies,[{to:phone,text:'How many?'}]);assert.equal(calls.notifications.length,1);
 assert.ok(JSON.stringify(calls.notifications[0]).includes('Price list'));
 s.enqueue([message]);await settle(s);assert.equal(calls.recognition,1);assert.equal(calls.replies.length,1);
 }finally{s.close();}
});
test('recognition failure does not run intent rules or send an automatic reply',async()=>{
 const {s,calls}=setup({transcript:null});try{s.enqueue([message]);await settle(s);const m=s.conversation(phone).inbound[0];assert.equal(m.state,'failed');assert.equal(m.body,'');assert.ok(m.attachment);assert.equal(calls.replies.length,0);}finally{s.close();}
});
test('disabled recognition never uploads audio; a recognized voice opt-out never receives a reply',async()=>{
 const disabled=setup({speech:()=>null});try{disabled.s.enqueue([message]);await settle(disabled.s);assert.equal(disabled.calls.recognition,0);assert.equal(disabled.s.conversation(phone).inbound[0].state,'sent');assert.match(disabled.calls.replies[0].text,/Sorry, we cannot listen to voice messages/);}finally{disabled.s.close();}
 const stop=setup({transcript:'STOP'});try{stop.s.enqueue([message]);await settle(stop.s);assert.equal(stop.calls.replies.length,0);assert.equal(stop.s.conversation(phone).customer.opted_out,1);}finally{stop.s.close();}
});
test('a configuration change during audio download prevents upload to the previous endpoint',async()=>{
 let current=cfg,finish;const {s,calls}=setup({speech:()=>current,download:()=>new Promise(resolve=>{finish=resolve;})});
 try{s.enqueue([message]);await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof finish,'function');current={...cfg,enabled:false};finish(audio);await settle(s);assert.equal(calls.recognition,0);assert.equal(calls.replies.length,0);}finally{s.close();}
});

test('expired voice is not uploaded or automatically answered',async()=>{
 const {s,calls}=setup();try{s.enqueue([{...message,timestamp:clock-86400000}]);await settle(s);assert.equal(s.conversation(phone).inbound[0].state,'expired');assert.equal(calls.recognition,0);assert.equal(calls.replies.length,0);}finally{s.close();}
});
test('manual pause still permits transcription but prevents an automatic reply',async()=>{
 const {s,calls}=setup();try{s.enqueue([{...message,id:'initial',text:'hello',attachment:undefined}]);await settle(s);const before=calls.replies.length;s.pause(phone,true);s.enqueue([message]);await settle(s);const row=s.conversation(phone).inbound.find(m=>m.id===message.id);assert.equal(row.body,'Price list');assert.equal(row.state,'paused');assert.equal(calls.recognition,1);assert.equal(calls.replies.length,before);}finally{s.close();}
});

test('connectivity check uploads only a synthetic PCM WAV and accepts a valid empty transcript',async()=>{
 const result=await testSpeech(cfg,async(url,opts)=>{
  assert.equal(url,endpoint);assert.equal(opts.body.get('model'),cfg.model);const file=opts.body.get('file');
  assert.equal(file.name,'voice.wav');assert.equal(file.type,'audio/wav');const data=Buffer.from(await file.arrayBuffer());
  assert.equal(data.toString('ascii',0,4),'RIFF');assert.equal(data.toString('ascii',8,12),'WAVE');assert.equal(data.readUInt32LE(24),16000);assert.equal(data.readUInt32LE(40),32000);assert.equal(data.subarray(44).every(x=>x===0),true);
  return Response.json({text:''});
 });
 assert.equal(result.ok,true);assert.ok(result.elapsedMs>=0);
 await assert.rejects(testSpeech(cfg,async()=>Response.json({ok:true})),/响应格式/);
});
test('manual voice retry recovers only transcript, never automatically replays an old rule',async()=>{
 let attempts=0;
 const {s,calls}=setup({download:async()=>{if(++attempts===1)throw Error('offline');return audio;}});
 try{s.enqueue([message]);await settle(s);assert.equal(s.conversation(phone).inbound[0].state,'failed');
 await assert.rejects(s.retryVoice('999999999',message.id),/不能重新识别/);
 assert.deepEqual(await s.retryVoice(phone,message.id),{ok:true});await settle(s);
 const row=s.conversation(phone).inbound[0];assert.equal(row.state,'recognized');assert.equal(row.body,'Price list');assert.ok(row.attachment);assert.equal(calls.replies.length,0);assert.equal(calls.recognition,1);
 await assert.rejects(s.retryVoice(phone,message.id),/不能重新识别/);assert.equal(calls.recognition,1);
 }finally{s.close();}
});
test('retry reservation prevents duplicate concurrent recognition and keeps service busy',async()=>{
 let release,attempts=0;const {s,calls}=setup({download:async()=>{if(++attempts===1)throw Error('offline');return new Promise(resolve=>{release=resolve;});}});
 try{s.enqueue([message]);await settle(s);const pending=s.retryVoice(phone,message.id);await assert.rejects(s.retryVoice(phone,message.id),/消息处理中/);assert.equal(s.idle(),false);release(audio);await pending;await settle(s);assert.equal(s.idle(),true);assert.equal(calls.recognition,1);assert.equal(calls.replies.length,0);}finally{s.close();}
});
test('compact audio metadata marks voice without exposing the download locator',async()=>{
 const {s}=setup({speech:()=>null});try{s.enqueue([{...message,attachment:{...message.attachment,raw:'private media locator'}}]);await settle(s);
 const attachment=JSON.parse(s.conversation(phone,true).inbound[0].attachment);assert.equal(attachment.kind,'audio');assert.equal(attachment.raw,undefined);assert.equal(attachment.provider,undefined);
 }finally{s.close();}
});

test('global speech limiter bounds active jobs, preserves FIFO and releases after failures',async()=>{
 const limiter=createSpeechLimiter({limit:2,maxQueue:2,waitMs:1000}),started=[],releases=[];
 const work=n=>limiter.run(()=>{started.push(n);return new Promise((resolve,reject)=>releases[n]={resolve,reject});});
 const a=work(0),b=work(1),c=work(2),d=work(3);
 await assert.rejects(work(4),/任务过多/);assert.deepEqual(started,[0,1]);assert.deepEqual(limiter.stats(),{active:2,queued:2});
 releases[1].resolve('b');assert.equal(await b,'b');assert.deepEqual(started,[0,1,2]);
 const failed=assert.rejects(a,/offline/);releases[0].reject(Error('offline'));await failed;assert.deepEqual(started,[0,1,2,3]);
 releases[2].resolve('c');releases[3].resolve('d');assert.deepEqual(await Promise.all([c,d]),['c','d']);assert.deepEqual(limiter.stats(),{active:0,queued:0});
});
test('expired queued speech jobs never download or upload audio',async()=>{
 const limiter=createSpeechLimiter({limit:1,maxQueue:2,waitMs:20});let finish,ran=false;
 const first=limiter.run(()=>new Promise(resolve=>{finish=resolve;}));
 const queued=limiter.run(()=>{ran=true;});await assert.rejects(queued,/排队超时/);
 assert.equal(ran,false);assert.deepEqual(limiter.stats(),{active:1,queued:0});finish();await first;assert.deepEqual(limiter.stats(),{active:0,queued:0});
});

test('speech disabled during recognition and drain retains transcript without replaying a reply',async()=>{
 let current=cfg,draining=false,finish;
 const {s,calls}=setup({speech:()=>current,isDraining:()=>draining,recognitionResponse:()=>new Promise(resolve=>{finish=resolve;})});
 try{
  s.enqueue([message]);await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof finish,'function');
  current={...cfg,enabled:false};draining=true;finish(Response.json({text:'Price list'}));await settle(s);
  const row=s.conversation(phone).inbound[0];assert.equal(row.body,'Price list');assert.equal(row.state,'disabled');assert.equal(calls.replies.length,0);
  draining=false;s.recover();await settle(s);assert.equal(calls.replies.length,0);assert.equal(calls.recognition,1);
 }finally{s.close();}
});
test('unchanged speech configuration preserves pending transcript across update drain without duplicate recognition',async()=>{
 let draining=false,finish;
 const {s,calls}=setup({isDraining:()=>draining,recognitionResponse:()=>new Promise(resolve=>{finish=resolve;})});
 try{
  s.enqueue([message]);await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof finish,'function');
  draining=true;finish(Response.json({text:'Price list'}));await settle(s);
  const row=s.conversation(phone).inbound[0];assert.equal(row.body,'Price list');assert.equal(row.state,'pending');assert.equal(calls.replies.length,0);
  draining=false;s.recover();await settle(s);assert.equal(calls.replies.length,1);assert.equal(calls.recognition,1);assert.equal(s.conversation(phone).inbound[0].state,'sent');
 }finally{s.close();}
});

test('manual transcription after text guidance preserves original reply and never sends again',async()=>{
 let current=null;const {s,calls}=setup({speech:()=>current});
 try{
  s.enqueue([message]);await settle(s);
  const original=s.conversation(phone).inbound[0];assert.equal(original.state,'sent');assert.equal(original.intent,'语音引导');assert.equal(calls.recognition,0);
  current=cfg;await s.retryVoice(phone,message.id);await settle(s);
  const row=s.conversation(phone).inbound[0];assert.equal(row.body,'Price list');assert.equal(row.state,'sent');assert.equal(row.reply,original.reply);assert.equal(calls.replies.length,1);assert.equal(calls.recognition,1);
 }finally{s.close();}
});

test('transient speech rejection retries once without downloading or changing provider',async()=>{
 const {transcribeWithRecovery}=require('../src/speech.cjs');
 let calls=0;const sleeps=[];
 const out=await transcribeWithRecovery(cfg,audio,async(url,opts)=>{
  assert.equal(url,endpoint);assert.equal(opts.headers.Authorization,'Bearer test-key');calls++;
  return calls===1?new Response('',{status:429,headers:{'Retry-After':'1'}}):Response.json({text:'Price please'});
 },{sleep:async ms=>sleeps.push(ms)});
 assert.equal(out,'Price please');assert.equal(calls,2);assert.deepEqual(sleeps,[1000]);
 for(const status of [401,403,400,500]){
  calls=0;await assert.rejects(transcribeWithRecovery(cfg,audio,async()=>{calls++;return new Response('',{status});},{sleep:async()=>{throw Error('must not retry');}}));assert.equal(calls,1);
 }
 calls=0;await assert.rejects(transcribeWithRecovery(cfg,audio,async()=>{calls++;throw Error('timeout');},{sleep:async()=>{}}));assert.equal(calls,1);
 calls=0;await assert.rejects(transcribeWithRecovery(cfg,audio,async()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':'60'}});},{sleep:async()=>{}}));assert.equal(calls,1);
 calls=0;await assert.rejects(transcribeWithRecovery(cfg,audio,async()=>{calls++;return new Response('',{status:503});},{sleep:async()=>{}}));assert.equal(calls,2);
});
test('configuration changes during speech recovery prevent another upload',async()=>{
 const {transcribeWithRecovery}=require('../src/speech.cjs');let allowed=true,calls=0;
 await assert.rejects(transcribeWithRecovery(cfg,audio,async()=>{calls++;return new Response('',{status:503});},{allowed:()=>allowed,sleep:async()=>{allowed=false;}}),/配置已变更/);
 assert.equal(calls,1);
});
test('automatic voice recovery sends exactly one reply and transcript notification',async()=>{
 let downloads=0,requests=0;
 const {s,calls}=setup({notify:true,download:async()=>{downloads++;return audio;},recognitionResponse:()=>++requests===1?new Response('',{status:503}):Response.json({text:'Price list'})});
 try{
  s.enqueue([message]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(s.idle(),true);assert.equal(downloads,1);assert.equal(calls.recognition,2);assert.equal(calls.replies.length,1);
  assert.equal(calls.notifications.length,1);assert.equal(calls.notifications[0].recognition_status,'recognized');assert.equal(s.conversation(phone).inbound[0].state,'sent');
 }finally{s.close();}
});

test('video transcription is opt-in and uses MP4 only with an explicitly enabled setting',async()=>{
 const video={data:Buffer.from('mp4 test fixture'),mime:'video/mp4',name:'video.mp4'};
 assert.equal(publicSpeech(cfg).video,false);
 await assert.rejects(transcribe(cfg,video,async()=>{throw Error('unexpected upload');}),/不支持/);
 assert.equal(await transcribe({...cfg,video:true},video,async(url,opts)=>{assert.equal(opts.body.get('file').name,'video.mp4');assert.equal(opts.body.get('file').type,'video/mp4');return Response.json({text:'Price list'});}), 'Price list');
 const item={...message,id:'video-1',attachment:{provider:'native',kind:'video',mime:'video/mp4',name:'video.mp4'}};
 for(const [enabled,caption] of [[false,''],[true,'price'],[true,'']]){
  const settings={...cfg,video:enabled};let downloads=0;
  const {s,calls}=setup({speech:()=>settings,download:async()=>{downloads++;return video;},notify:true});
  try{
   s.enqueue([{...item,text:caption}]);await settle(s);
   assert.equal(downloads,enabled&&!caption?1:0);
   assert.equal(calls.recognition,downloads);
   assert.equal(calls.notifications.length,1);
   assert.equal(calls.notifications[0].message_type,'video');
   assert.equal(calls.notifications[0].recognition_status,downloads?'recognized':'unrecognized');
   if(downloads){const row=s.conversation(phone,true).inbound[0];assert.equal(row.body,'Price list');assert.equal(JSON.parse(row.attachment).speech,'recognized');assert.equal(calls.replies[0].text,'How many?');}
  }finally{s.close();}
 }
});

test('Cloudflare native Whisper uses JSON base64, strict endpoint matching and no alternate provider',async()=>{
 const model='@cf/openai/whisper-large-v3-turbo',url='https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/ai/run/'+model,settings={enabled:true,url,model,key:'cf-token'};
 assert.equal(validateSpeech(settings).url,url);
 assert.throws(()=>validateSpeech({...settings,url:url.replace('api.cloudflare.com','fake.example')}));
 assert.throws(()=>validateSpeech({...settings,model:'whisper-1'}));
 assert.throws(()=>validateSpeech({...settings,key:''}));
 const text=await transcribe(settings,audio,async(endpoint,opts)=>{
  assert.equal(endpoint,url);assert.equal(opts.headers.Authorization,'Bearer cf-token');assert.equal(opts.headers['Content-Type'],'application/json');assert.equal(opts.redirect,'error');
  const payload=JSON.parse(opts.body);assert.equal(Buffer.from(payload.audio,'base64').toString(),'test fixture');assert.equal(payload.task,'transcribe');assert.equal(payload.vad_filter,true);assert.equal(payload.condition_on_previous_text,false);
  return Response.json({success:true,result:{text:'  नमस्ते  '}});
 });assert.equal(text,'नमस्ते');
 await assert.rejects(transcribe(settings,audio,async()=>Response.json({success:false,result:{text:'bad'}})),/响应格式/);
 assert.equal((await testSpeech(settings,async()=>Response.json({success:true,result:{text:''}}))).ok,true);
});

test('Cloudflare Whisper accepts explicit Bengali, Nepali and Gujarati hints and returns detected language confidence',async()=>{
 const {transcribe}=require('../src/speech.cjs');
 for(const language of ['bn','ne','gu']){
  let metadata;
  const value=await transcribe({...cfg,url:'https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/ai/run/@cf/openai/whisper-large-v3-turbo',model:'@cf/openai/whisper-large-v3-turbo',language},audio,async(url,opts)=>{
   const payload=JSON.parse(opts.body);assert.equal(payload.language,language);assert.equal(payload.task,'transcribe');assert.match(payload.initial_prompt,/JOVISION/);
   return Response.json({success:true,result:{text:'নমস্কার',transcription_info:{language,language_probability:0.91,duration:4.2}}});
  },{onMetadata:value=>{metadata=value;}});
  assert.equal(value,'নমস্কার');assert.deepEqual(metadata,{language,confidence:0.91});
 }
});
test('language settings default to auto, validate supported hints and pass language to compatible endpoints',async()=>{
 assert.equal(validateSpeech(cfg).language,'auto');
 for(const language of ['bn','ne','gu','en','hi','ur','ar','fr','es','pt'])assert.equal(validateSpeech({...cfg,language}).language,language);
 assert.throws(()=>validateSpeech({...cfg,language:'not-a-language'}),/语言设置无效/);
 assert.equal(publicSpeech({...cfg,language:'bn'}).language,'bn');
 await transcribe({...cfg,language:'ne'},audio,async(url,opts)=>{
  assert.equal(opts.body.get('language'),'ne');return Response.json({text:'नमस्ते'});
 });
});
test('manual re-transcription updates only the selected voice transcript and never replays replies or webhooks',async()=>{
 let requests=0;const speech={...cfg,language:'gu'};
 const {s,calls}=setup({speech:()=>speech,notify:true,recognitionResponse:opts=>{
  requests++;assert.equal(opts.body.get('language'),'gu');return Response.json({text:requests===1?'Price list':'Corrected Gujarati transcript'});
 }});
 try{
  s.enqueue([message]);await settle(s);
  const before=s.conversation(phone).inbound[0];assert.equal(before.body,'Price list');assert.equal(before.state,'sent');
  const replyCount=calls.replies.length,noticeCount=calls.notifications.length;
  assert.equal(replyCount,1);assert.equal(noticeCount,1);
  assert.deepEqual(await s.retranscribeVoice(phone,message.id),{ok:true});
  const after=s.conversation(phone).inbound[0];assert.equal(after.body,'Corrected Gujarati transcript');assert.equal(after.state,'sent');
  assert.equal(after.translation,'');assert.equal(after.translation_state,'');
  assert.equal(calls.replies.length,replyCount);assert.equal(calls.notifications.length,noticeCount);assert.equal(calls.recognition,2);
 }finally{s.close();}
});

test('non-Whisper models do not receive unsupported language parameters',async()=>{
 await transcribe({...cfg,model:'FunAudioLLM/SenseVoiceSmall',language:'bn'},audio,async(url,opts)=>{
  assert.equal(opts.body.get('language'),null);return Response.json({text:'hello'});
 });
});


test('manual re-transcription updates the transcript without replaying the old reply or webhook',async()=>{
 let recognition=0;
 const {s,calls}=setup({notify:true,recognitionResponse:()=>Response.json({text:++recognition===1?'Price list':'Updated transcript'})});
 try{
  s.enqueue([message]);await settle(s);
  assert.equal(calls.replies.length,1);assert.equal(calls.notifications.length,1);
  assert.deepEqual(await s.retranscribeVoice(phone,message.id),{ok:true});
  assert.equal(s.conversation(phone).inbound[0].body,'Updated transcript');
  assert.equal(calls.replies.length,1);assert.equal(calls.notifications.length,1);
 }finally{s.close();}
});

test('manual re-transcription releases a queued STOP after completion or download failure',async()=>{
 for(const fail of [false,true]){
  let downloads=0,release;
  const {s,calls}=setup({notify:true,download:async()=>{if(++downloads===1)return audio;return new Promise((resolve,reject)=>{release=()=>fail?reject(Error('offline')):resolve(audio);});}});
  try{
   s.enqueue([message]);await settle(s);
   assert.equal(calls.replies.length,1);
   const correction=s.retranscribeVoice(phone,message.id);
   const outcome=correction.then(value=>({value}),error=>({error}));
   for(let i=0;i<100&&!release;i++)await new Promise(r=>setImmediate(r));
   assert.equal(typeof release,'function');
   s.enqueue([{...message,id:'next-stop',text:'STOP',attachment:undefined,timestamp:clock+1}]);
   assert.equal(s.conversation(phone).inbound.find(m=>m.id==='next-stop').state,'pending');
   release();const result=await outcome;
   if(fail)assert.match(result.error?.message||'',/重新识别失败/);
   else assert.match(result.error?.message||'',/语音识别配置已变更/);
   await settle(s);
   assert.equal(s.conversation(phone).customer.opted_out,1);
   assert.notEqual(s.conversation(phone).inbound.find(m=>m.id==='next-stop').state,'pending');
   assert.equal(calls.replies.length,1);assert.equal(calls.notifications.length,2);
  }finally{s.close();}
 }
});


test('country hints prioritize explicit per-message and configured languages without assuming India or unknown callers',()=>{
 const {voiceLanguage}=require('../src/speech.cjs');
 assert.equal(voiceLanguage({language:'auto'},'BD'),'bn');assert.equal(voiceLanguage({},'NP'),'ne');assert.equal(voiceLanguage({},'PK'),'ur');
 assert.equal(voiceLanguage({},'IN'),'auto');assert.equal(voiceLanguage({},''),'auto');assert.equal(voiceLanguage({language:'en'},'BD'),'en');assert.equal(voiceLanguage({language:'en'},'BD','auto'),'auto');assert.equal(voiceLanguage({},'BD','hi'),'hi');assert.throws(()=>voiceLanguage({},'BD','invalid'),/语言设置无效/);
});


test('Bangladesh caller and verified LID phone mapping pass Bengali to the configured recognizer; manual override does not replay replies',async()=>{
 const hints=[],speech={...cfg,language:'auto'},bd='8801712345678',alias='lid:123456789012345';
 const {s,calls}=setup({speech:()=>speech,recognitionResponse:opts=>{hints.push(opts.body.get('language'));return Response.json({text:'Price list'});}});
 try{
  s.enqueue([{...message,id:'bd-voice',from:bd},{...message,id:'lid-voice',from:alias,phoneNumber:bd}]);await settle(s);
  assert.deepEqual(hints,['bn','bn']);const replies=calls.replies.length;
  assert.deepEqual(await s.retranscribeVoice(bd,'bd-voice','auto'),{ok:true});await settle(s);assert.equal(hints.at(-1),null);assert.equal(calls.replies.length,replies);
  assert.deepEqual(await s.retranscribeVoice(bd,'bd-voice','en'),{ok:true});await settle(s);assert.equal(hints.at(-1),'en');assert.equal(calls.replies.length,replies);
 }finally{s.close();}
});

const cfSpeech={...cfg,url:'https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/ai/run/@cf/openai/whisper-large-v3-turbo',model:'@cf/openai/whisper-large-v3-turbo',language:'auto'};
const cfTranscript=(text,language,confidence)=>Response.json({success:true,result:{text,transcription_info:{language,language_probability:confidence,duration:3}}});
test('low country-hint language confidence permits one same-provider automatic comparison, selecting a materially stronger result',async()=>{
 const {transcribeWithLanguageRecovery}=require('../src/speech.cjs');const hints=[],usage=[];let metadata;
 const value=await transcribeWithLanguageRecovery(cfSpeech,audio,async(url,opts)=>{
  assert.equal(url,cfSpeech.url);assert.equal(opts.headers.Authorization,'Bearer test-key');
  hints.push(JSON.parse(opts.body).language||'auto');
  return hints.length===1?cfTranscript('first','bn',0.40):cfTranscript('corrected','en',0.95);
 },{region:'BD',recordUsage:d=>usage.push(d),onMetadata:m=>metadata=m});
 assert.equal(value,'corrected');assert.deepEqual(hints,['bn','auto']);assert.deepEqual(metadata,{language:'en',confidence:0.95});
 assert.equal(usage.reduce((n,d)=>n+(d.requests||0),0),2);
});
test('language comparison preserves explicit choices, unknown confidence, opt-out, failed or weaker alternatives',async()=>{
 const {transcribeWithLanguageRecovery}=require('../src/speech.cjs');
 for(const scenario of [
  {settings:{...cfSpeech,language:'bn'},region:'BD',first:cfTranscript('first','bn',0.3),count:1},
  {region:'BD',languageOverride:'ne',first:cfTranscript('first','ne',0.3),count:1},
  {region:'IN',first:cfTranscript('first','hi',0.3),count:1},
  {region:'BD',first:cfTranscript('first','bn',undefined),count:1},
  {region:'BD',first:cfTranscript('first','bn',0.92),count:1},
  {region:'BD',first:cfTranscript('STOP','bn',0.3),count:1,expected:'STOP'},
  {region:'BD',first:cfTranscript('first','bn',0.3),second:cfTranscript('weaker','en',0.55),count:2},
  {region:'BD',first:cfTranscript('first','bn',0.3),second:new Response('',{status:503}),count:2},
 ]){
  let n=0,metadata;const {settings=cfSpeech,region,languageOverride,first,second,count,expected='first'}=scenario;
  const value=await transcribeWithLanguageRecovery(settings,audio,async()=>++n===1?first:second,{region,languageOverride,onMetadata:m=>metadata=m});
  assert.equal(n,count);assert.equal(value,expected);assert.ok(metadata);
 }
});
test('transport recovery consumes the two-upload budget; configuration changes suppress optional language comparison',async()=>{
 const {transcribeWithLanguageRecovery}=require('../src/speech.cjs');let n=0;
 const text=await transcribeWithLanguageRecovery(cfSpeech,audio,async()=>++n===1?new Response('',{status:503}):cfTranscript('first','bn',0.3),{region:'BD',sleep:async()=>{}});
 assert.equal(text,'first');assert.equal(n,2);
 let allowed=true;n=0;
 const original=await transcribeWithLanguageRecovery(cfSpeech,audio,async()=>{n++;allowed=false;return cfTranscript('first','bn',0.3);},{region:'BD',allowed:()=>allowed});
 assert.equal(original,'first');assert.equal(n,1);
});
