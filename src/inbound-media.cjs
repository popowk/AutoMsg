'use strict';
const {readBounded,discardBody}=require('./bounded-body.cjs');
const MAX=16*1024*1024;
const kinds=new Set(['image','video','audio','document','sticker']);
const allowed=new Set(['image/jpeg','image/png','image/webp','video/mp4','audio/ogg','audio/mpeg','audio/mp4','audio/aac','audio/amr','audio/wav','audio/x-wav','audio/webm','application/pdf','application/octet-stream']);
function mediaKind(a){
 const kind=String(a?.kind||'').replace(/Message$/i,'').toLowerCase(),mime=String(a?.mime||'').toLowerCase();
 if(kinds.has(kind))return kind;
 if(['ptt','voice'].includes(kind))return 'audio';
 for(const k of ['image','audio','video'])if(mime.startsWith(k+'/'))return k;
 return kind;
}
function unwrapMessage(m){
 let content=m;
 for(let i=0;i<5;i++){
  if(!content||content.viewOnceMessage||content.viewOnceMessageV2||content.viewOnceMessageV2Extension)return null;
  const nested=content.ephemeralMessage?.message||content.documentWithCaptionMessage?.message||content.deviceSentMessage?.message||content.editedMessage?.message;
  if(!nested)return content;
  content=nested;
 }
 return null;
}
// Some adapters put user-authored captions only in the attachment envelope.
// Never interpret attachment names, descriptions or call metadata as text.
function captionText(body,raw){
 const text=typeof body==='string'?body:'';
 let a=raw;try{if(typeof raw==='string')a=JSON.parse(raw);}catch{return text;}
 if(!a||typeof a!=='object'||!['image','video'].includes(mediaKind(a)))return text;
 let caption=typeof a.caption==='string'?a.caption.trim():'';
 if(!caption&&a.provider==='native'&&typeof a.raw==='string'&&a.raw.length<=256*1024)try{const content=unwrapMessage(JSON.parse(a.raw).message);const item=content?.imageMessage||content?.videoMessage||content?.documentMessage;caption=typeof item?.caption==='string'?item.caption.trim():'';}catch{}
 return (text.trim()||caption).slice(0,8192);
}
const mediaLimit=value=>Number.isSafeInteger(value)&&value>0?Math.min(value,MAX):MAX;
async function readAttachment(stream,mime,name,maxBytes=MAX){
 const limit=mediaLimit(maxBytes);
 const data=await readBounded(stream,limit,'附件过大',{destroy:true});let type=String(mime||'').split(';')[0].trim().toLowerCase();
 // Only sniff well-known binary image signatures, never HTML or SVG.
 if(!type||type==='application/octet-stream'){
  if(data.length>=3&&data[0]===255&&data[1]===216&&data[2]===255)type='image/jpeg';
  else if(data.subarray(0,8).toString('hex')==='89504e470d0a1a0a')type='image/png';
  else if(data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP')type='image/webp';
 }
 return {data,mime:allowed.has(type)?type:'application/octet-stream',name:String(name||'attachment').slice(0,120)};
}
// Bound the entire native media operation, including opening the stream.
// Some engine versions may ignore AbortSignal; destroy any late-arriving stream.
async function readNativeAttachment(open,mime,name,timeoutMs=45000,maxBytes=MAX){
 const controller=new AbortController();let stream,timer,expired=false;
 const stop=()=>{try{stream?.destroy?.();}catch{}};
 const deadline=new Promise((_,reject)=>{
  timer=setTimeout(()=>{expired=true;controller.abort();stop();reject(Error('附件下载超时'));},timeoutMs);
 });
 const operation=(async()=>{
  stream=await open(controller.signal);
  if(expired){stop();throw Error('附件下载超时');}
  const asset=await readAttachment(stream,mime,name,maxBytes);
  if(expired)throw Error('附件下载超时');
  return asset;
 })();
 try{return await Promise.race([operation,deadline]);}
 finally{clearTimeout(timer);}
}
module.exports={MAX,mediaLimit,readAttachment,readNativeAttachment,discardBody,captionText,mediaKind,unwrapMessage};
