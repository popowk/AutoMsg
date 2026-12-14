'use strict';
// OpenAI-compatible multipart transcription; explicitly configured by the owner.
// Audio is sent only to the configured endpoint, never to a fallback provider.
const {mediaKind}=require('./inbound-media.cjs');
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
function validateSpeech(input,previous={}){
 if(!input||typeof input!=='object')throw Error('语音识别配置无效');
 if(input.clear===true)return {enabled:false,video:false,url:'',model:'',key:''};
 const enabled=input.enabled===true,url=String(input.url||previous.url||'').trim(),model=String(input.model||previous.model||'').trim(),key=input.clearKey===true?'':String(input.key||(url===previous.url?previous.key:'')||'').trim();
 if(url){const u=new URL(url);if(url.length>2048||u.username||u.password||u.hash||u.search||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))||!u.pathname.endsWith('/audio/transcriptions'))throw Error('请填写完整语音转文字接口（HTTPS 或本机 HTTP）');}
 if(model.length>128||key.length>8192||/[\r\n]/.test(key))throw Error('模型或密钥无效');
 if(enabled&&(!url||!model))throw Error('启用前请填写识别接口及模型');
 return {enabled,video:input.video===undefined?previous.video===true:input.video===true,url,model,key};
}
function publicSpeech(s){return {enabled:s?.enabled===true,video:s?.video===true,url:s?.url||'',model:s?.model||'',hasKey:!!s?.key};}
function audioAsset(raw){
 try{const a=JSON.parse(raw||'null');if(a&&(mediaKind(a)==='audio'||/^audio\//i.test(a.mime||'')))return a;}catch{}
 return null;
}
function videoAsset(raw){
 try{const a=JSON.parse(raw||'null');if(a&&(mediaKind(a)==='video'||/^video\/mp4(?:;|$)/i.test(a.mime||'')))return a;}catch{}
 return null;
}
function speechAsset(raw,settings){return audioAsset(raw)||(settings?.video===true?videoAsset(raw):null);}
async function transcribe(settings,asset,fetchImpl=globalThis.fetch,{allowEmpty=false}={}){
 const s=validateSpeech(settings);
 if(!s.enabled||!asset?.data?.length||asset.data.length>MAX_AUDIO)throw Error('语音识别不可用或附件超限');
 const mime=String(asset.mime||'').split(';')[0].toLowerCase();
 const extensions={'audio/ogg':'ogg','audio/mpeg':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/amr':'amr','audio/wav':'wav','audio/webm':'webm','audio/x-wav':'wav'};
 const ext=extensions[mime]||(s.video&&mime==='video/mp4'?'mp4':'');if(!ext)throw Error('不支持的语音格式');
 const body=new FormData();body.append('model',s.model);body.append('file',new Blob([asset.data],{type:mime}),(mime==='video/mp4'?'video.':'voice.')+ext);body.append('response_format','json');
 const res=await fetchImpl(s.url,{method:'POST',body,headers:s.key?{Authorization:'Bearer '+s.key}:{},redirect:'error',signal:AbortSignal.timeout(45000)});
 if(!res.ok||!res.body||Number(res.headers?.get('content-length'))>MAX_RESPONSE){
  try{await res.body?.cancel?.();}catch{}
  const error=Error('语音识别服务请求失败');
  if(!res.ok){
   error.status=res.status;
   const raw=String(res.headers?.get('retry-after')||'').trim();
   const delay=/^\d+$/.test(raw)?Number(raw)*1000:raw?Date.parse(raw)-Date.now():0;
   error.retryAfterMs=Number.isFinite(delay)?Math.max(0,delay):Infinity;
  }
  throw error;
 }
 const chunks=[];let size=0;for await(const chunk of res.body){size+=chunk.length;if(size>MAX_RESPONSE)throw Error('语音识别响应过大');chunks.push(Buffer.from(chunk));}
 const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(typeof result?.text!=='string')throw Error('语音识别响应格式无效');
 const text=result.text.trim().slice(0,8192);if(!text&&!allowEmpty)throw Error('未识别到有效语音');return text;
}
// Retry only a clear transient HTTP rejection, with the same downloaded
// bytes and configured provider. Never retry an ambiguous transport error.
async function transcribeWithRecovery(settings,asset,fetchImpl,{allowed=()=>true,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 if(!allowed())throw Error('语音识别配置已变更');
 try{return await transcribe(settings,asset,fetchImpl);}
 catch(error){
  if(![429,502,503,504].includes(error.status)||!allowed())throw error;
  const delay=Math.max(250,error.retryAfterMs||0);
  if(delay>2000)throw error;
  await sleep(delay);
  if(!allowed())throw Error('语音识别配置已变更');
  return transcribe(settings,asset,fetchImpl);
 }
}
// A synthetic one-second PCM WAV tests the configured model without using customer data.
function testAudio(){
 const rate=16000,size=rate*2,data=Buffer.alloc(44+size);
 data.write('RIFF',0);data.writeUInt32LE(36+size,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(size,40);
 return {data,mime:'audio/wav',name:'test.wav'};
}
async function testSpeech(settings,fetchImpl=globalThis.fetch){
 const start=Date.now();await withSpeechSlot(()=>transcribe({...settings,enabled:true},testAudio(),fetchImpl,{allowEmpty:true}));
 return {ok:true,elapsedMs:Date.now()-start};
}
module.exports={validateSpeech,publicSpeech,audioAsset,videoAsset,speechAsset,transcribe,transcribeWithRecovery,testSpeech,createSpeechLimiter,withSpeechSlot};
