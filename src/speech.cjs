'use strict';
// OpenAI-compatible multipart transcription; explicitly configured by the owner.
// Audio is sent only to the configured endpoint, never to a fallback provider.
const {mediaKind}=require('./inbound-media.cjs');
const {validateRecognition,publicRecognition,cloudflareSpeechUrl,SPEECH_LANGUAGES}=require('./recognition-config.cjs');
const {readBounded,discardBody}=require('./bounded-body.cjs');
const MAX_AUDIO=16*1024*1024,MAX_RESPONSE=128*1024;
// One shared budget for all accounts and connection tests. Reserve before
// downloading media so waiting jobs do not retain large audio buffers.
function createSpeechLimiter({limit=3,maxQueue=150,waitMs=60000}={}){
 let active=0;const queue=[];
 function pump(){
  while(active<limit&&queue.length){
   const next=queue.shift();clearTimeout(next.timer);active++;
   // Keep the slot until the underlying task actually settles.
   Promise.resolve().then(next.task).then(value=>{active--;pump();next.resolve(value);},err=>{active--;pump();next.reject(err);});
  }
 }
 function run(task){
  if(active>=limit&&queue.length>=maxQueue)return Promise.reject(Error('语音识别任务过多'));
  return new Promise((resolve,reject)=>{
   const next={task,resolve,reject,timer:null};
   next.timer=setTimeout(()=>{const i=queue.indexOf(next);if(i>=0){queue.splice(i,1);reject(Error('语音识别排队超时'));}},waitMs);
   queue.push(next);pump();
  });
 }
 return {run,stats:()=>({active,queued:queue.length})};
}
const speechLimiter=createSpeechLimiter();
const withSpeechSlot=task=>speechLimiter.run(task);
const validateSpeech=(input,previous)=>validateRecognition(input,previous,'speech');
const publicSpeech=publicRecognition;
// Calling-code region is a hint, not proof of spoken language. Avoid
// forcing a language in India or ambiguous shared-code regions.
const countryHints=Object.freeze({BD:'bn',NP:'ne',PK:'ur'});
function voiceLanguage(settings,region,override=''){
 if(override!==''&&!SPEECH_LANGUAGES.has(override))throw Error('语音识别语言设置无效');
 if(override)return override;
 if(settings?.language&&settings.language!=='auto')return settings.language;
 return Object.hasOwn(countryHints,region)?countryHints[region]:'auto';
}
function audioAsset(raw){
 try{const a=JSON.parse(raw||'null');if(a&&(mediaKind(a)==='audio'||/^audio\//i.test(a.mime||'')))return a;}catch{}
 return null;
}
function videoAsset(raw){
 try{const a=JSON.parse(raw||'null');if(a&&(mediaKind(a)==='video'||/^video\/mp4(?:;|$)/i.test(a.mime||'')))return a;}catch{}
 return null;
}
function speechAsset(raw,settings){return audioAsset(raw)||(settings?.video===true?videoAsset(raw):null);}
async function transcribe(settings,asset,fetchImpl=globalThis.fetch,{allowEmpty=false,recordUsage=()=>{},onMetadata=()=>{},timeoutMs=45000}={}){
 const s=validateSpeech(settings);
 if(!s.enabled||!asset?.data?.length||asset.data.length>MAX_AUDIO)throw Error('语音识别不可用或附件超限');
 const mime=String(asset.mime||'').split(';')[0].toLowerCase();
 const extensions={'audio/ogg':'ogg','audio/mpeg':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/amr':'amr','audio/wav':'wav','audio/webm':'webm','audio/x-wav':'wav'};
 const ext=extensions[mime]||(s.video&&mime==='video/mp4'?'mp4':'');if(!ext)throw Error('不支持的语音格式');
 const cloudflare=cloudflareSpeechUrl(s.url),headers=s.key?{Authorization:'Bearer '+s.key}:{};let body;const language=/whisper/i.test(s.model)&&s.language&&s.language!=='auto'?s.language:'';
 if(cloudflare){headers['Content-Type']='application/json';body=JSON.stringify({audio:Buffer.from(asset.data).toString('base64'),task:'transcribe',vad_filter:true,condition_on_previous_text:false,...(language?{language}:{}),initial_prompt:'JOVISION CCTV security cameras, NVR, DVR, XVR recorder, IP camera, solar camera, 4G camera, Wi-Fi camera, ONVIF, H.265, product model numbers.'});}
 else{body=new FormData();body.append('model',s.model);body.append('file',new Blob([asset.data],{type:mime}),(mime==='video/mp4'?'video.':'voice.')+ext);body.append('response_format','json');if(language)body.append('language',language);}
 recordUsage({requests:1});
 let res;try{res=await fetchImpl(s.url,{method:'POST',body,headers,redirect:'error',signal:AbortSignal.timeout(timeoutMs)});}catch{const error=Error('语音识别服务暂不可用');error.transient=true;throw error;}
 if(!res.ok||!res.body||Number(res.headers?.get('content-length'))>MAX_RESPONSE){
  await discardBody(res);
  const error=Error('语音识别服务请求失败');
  if(!res.ok){
   error.status=res.status;
   const raw=String(res.headers?.get('retry-after')||'').trim();
   const delay=/^\d+$/.test(raw)?Number(raw)*1000:raw?Date.parse(raw)-Date.now():0;
   error.retryAfterMs=Number.isFinite(delay)?Math.max(0,delay):Infinity;
  }
  throw error;
 }
 const payload=JSON.parse((await readBounded(res.body,MAX_RESPONSE,'语音识别响应过大')).toString('utf8'));const result=cloudflare?(payload?.success===true?payload.result:null):payload;if(typeof result?.text!=='string')throw Error('语音识别响应格式无效');
 const info=cloudflare?result.transcription_info||{}:{};
 try{onMetadata({language:typeof info.language==='string'?info.language:'',confidence:typeof info.language_probability==='number'&&Number.isFinite(info.language_probability)?Math.max(0,Math.min(1,info.language_probability)):null});}catch{}
 const duration=cloudflare?info.duration:result.duration;
 recordUsage(typeof duration==='number'&&Number.isFinite(duration)&&duration>=0&&duration<=86400?{audioMs:Math.round(duration*1000)}:{unknownDuration:1});
 const text=result.text.trim().slice(0,8192);if(!text&&!allowEmpty)throw Error('未识别到有效语音');return text;
}
// Retry only a clear transient HTTP rejection, with the same downloaded
// bytes and configured provider. Never retry an ambiguous transport error.
async function transcribeWithRecovery(settings,asset,fetchImpl,{allowed=()=>true,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),recordUsage=()=>{},onMetadata=()=>{}}={}){
 if(!allowed())throw Error('语音识别配置已变更');
 try{return await transcribe(settings,asset,fetchImpl,{recordUsage,onMetadata});}
 catch(error){
  if(![429,502,503,504].includes(error.status)||!allowed())throw error;
  const delay=Math.max(250,error.retryAfterMs||0);
  if(delay>2000)throw error;
  await sleep(delay);
  if(!allowed())throw Error('语音识别配置已变更');
  return transcribe(settings,asset,fetchImpl,{recordUsage,onMetadata});
 }
}
// A country-derived hint is provisional. Compare with automatic language detection
// only when the provider reports weak language confidence. This is NOT word accuracy.
// At most two uploads total, on the same configured endpoint, within the existing slot.
// Explicit language choices, missing confidence and non-Cloudflare providers never retry here.
async function transcribeWithLanguageRecovery(settings,asset,fetchImpl,{region='',languageOverride='',allowed=()=>true,recordUsage=()=>{},onMetadata=()=>{},sleep}={}){
 const hint=voiceLanguage(settings,region,languageOverride);
 const firstSettings={...settings,language:hint};
 let requests=0,first={language:'',confidence:null};
 const usage=delta=>{requests+=delta.requests||0;recordUsage(delta);};
 const text=await transcribeWithRecovery(firstSettings,asset,fetchImpl,{allowed,recordUsage:usage,onMetadata:value=>{first=value;},...(sleep?{sleep}:{})});
 let selected=text,metadata=first;
 const provisional=!languageOverride&&(!settings.language||settings.language==='auto')&&hint!=='auto';
 // Preserve an explicit opt-out rather than letting a second hypothesis hide it.
 const stop=/^(?:stop|unsubscribe|退订|取消订阅)$/iu.test(text.trim());
 if(provisional&&cloudflareSpeechUrl(settings.url)&&requests===1&&!stop&&typeof first.confidence==='number'&&first.confidence<0.65&&allowed()){
  let second={language:'',confidence:null};
  try{
   const alternative=await transcribe({...firstSettings,language:'auto'},asset,fetchImpl,{recordUsage:usage,onMetadata:value=>{second=value;},timeoutMs:12000});
   if(allowed()&&typeof second.confidence==='number'&&second.confidence>=0.85&&second.confidence-first.confidence>=0.15){
    selected=alternative;metadata=second;
   }
  }catch{ /* Keep the completed first result; optional recovery must not lose it. */ }
 }
 onMetadata(metadata);
 return selected;
}
// A synthetic one-second PCM WAV tests the configured model without using customer data.
function testAudio(){
 const rate=16000,size=rate*2,data=Buffer.alloc(44+size);
 data.write('RIFF',0);data.writeUInt32LE(36+size,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(size,40);
 return {data,mime:'audio/wav',name:'test.wav'};
}
async function testSpeech(settings,fetchImpl=globalThis.fetch,{recordUsage=()=>{}}={}){
 const start=Date.now();await withSpeechSlot(()=>transcribe({...settings,enabled:true},testAudio(),fetchImpl,{allowEmpty:true,recordUsage}));
 return {ok:true,elapsedMs:Date.now()-start};
}
module.exports={voiceLanguage,validateSpeech,publicSpeech,audioAsset,videoAsset,speechAsset,transcribe,transcribeWithRecovery,transcribeWithLanguageRecovery,testSpeech,createSpeechLimiter,withSpeechSlot};
