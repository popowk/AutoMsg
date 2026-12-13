'use strict';
const MAX=16*1024*1024;
const kinds=new Set(['image','video','audio','document','sticker']);
const allowed=new Set(['image/jpeg','image/png','image/webp','video/mp4','audio/ogg','audio/mpeg','audio/mp4','audio/aac','audio/amr','audio/wav','audio/x-wav','audio/webm','application/pdf','application/octet-stream']);
// Some adapters put user-authored captions only in the attachment envelope.
// Never interpret attachment names, descriptions or call metadata as text.
function captionText(body,raw){
 const text=typeof body==='string'?body:'';
 let a=raw;try{if(typeof raw==='string')a=JSON.parse(raw);}catch{return text;}
 if(!a||typeof a!=='object'||!(['image','video'].includes(a.kind)||/^(?:image|video)\//i.test(a.mime||'')))return text;
 return (text.trim()||(typeof a.caption==='string'?a.caption.trim():'')).slice(0,8192);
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
 const type=String(mime||'').split(';')[0].toLowerCase();
 return {data:Buffer.concat(chunks,size),mime:allowed.has(type)?type:'application/octet-stream',name:String(name||'attachment').slice(0,120)};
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
module.exports={MAX,mediaLimit,metadata,download,readAttachment,readNativeAttachment,discardBody,captionText};
