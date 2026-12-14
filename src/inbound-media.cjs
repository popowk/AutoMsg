'use strict';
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
 if(!a||typeof a!=='object'||!['image','video','document'].includes(mediaKind(a)))return text;
 let caption=typeof a.caption==='string'?a.caption.trim():'';
 if(!caption&&a.provider==='native'&&typeof a.raw==='string'&&a.raw.length<=256*1024)try{const content=unwrapMessage(JSON.parse(a.raw).message);const item=content?.imageMessage||content?.videoMessage||content?.documentMessage;caption=typeof item?.caption==='string'?item.caption.trim():'';}catch{}
 return (text.trim()||caption).slice(0,8192);
}
async function discardBody(response){try{await response?.body?.cancel?.();}catch{}}
const mediaLimit=value=>Number.isSafeInteger(value)&&value>0?Math.min(value,MAX):MAX;
async function readAttachment(stream,mime,name,maxBytes=MAX){
 const limit=mediaLimit(maxBytes);
 let size=0;const chunks=[];
 for await(const chunk of stream){
  const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;
  if(size>limit){stream.destroy?.();throw Error('附件过大');}chunks.push(bytes);
 }
 const data=Buffer.concat(chunks,size);let type=String(mime||'').split(';')[0].trim().toLowerCase();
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
function metadata(m){
 if(!kinds.has(m.type)||!/^\d{1,40}$/.test(String(m[m.type]?.id||'')))return null;
 const a=m[m.type];return {id:String(a.id),kind:m.type,mime:String(a.mime_type||'').slice(0,100),name:String(a.filename||m.type).slice(0,120),caption:String(a.caption||'').slice(0,4096)};
}
async function download(settings,asset,fetchImpl=globalThis.fetch,maxBytes=MAX){
 const limit=mediaLimit(maxBytes);
 if(!settings?.token||!asset||!/^\d{1,40}$/.test(asset.id))throw Error('附件不存在');
 const headers={Authorization:'Bearer '+settings.token};
 const info=await fetchImpl('https://graph.facebook.com/'+settings.version+'/'+asset.id+'?phone_number_id='+settings.phone,{headers,redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!info.ok){await discardBody(info);throw Error('附件已失效或无法读取');}
 const meta=await info.json(),url=new URL(meta.url);
 if(url.protocol!=='https:'||url.hostname!=='lookaside.fbsbx.com'||url.username||url.password||url.port)throw Error('附件地址无效');
 if(Number(meta.file_size)>limit)throw Error(limit===MAX?'附件超过本程序 16 MB 下载限制':'附件超过识别大小限制');
 const response=await fetchImpl(url.href,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok||!response.body){await discardBody(response);throw Error('附件下载失败');}
 if(Number(response.headers.get('content-length'))>limit){await discardBody(response);throw Error('附件过大');}
 return readAttachment(response.body,meta.mime_type||asset.mime,asset.name,limit);
}
module.exports={MAX,mediaLimit,metadata,download,readAttachment,readNativeAttachment,discardBody,captionText,mediaKind,unwrapMessage};
