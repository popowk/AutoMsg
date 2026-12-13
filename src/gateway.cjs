'use strict';
const {phoneFromJid,referral,nativeReferral}=require('./customer-attribution.cjs');
const crypto=require('node:crypto');
const {callRecord}=require('./call-events.cjs');
const {MAX,mediaLimit,readAttachment,discardBody}=require('./inbound-media.cjs');
const {toJid,fromJid}=require('./message-address.cjs');
function validate(input,old={}){
 const port=Number(input.port||3000),session=String(input.session||'default').trim(),key=String(input.key||old.key||''),secret=String(input.gatewaySecret||old.secret||'');
 if(!Number.isInteger(port)||port<1||port>65535||port===8765||!/^[A-Za-z0-9_-]{1,64}$/.test(session)||!key||key.length>8192||secret.length<16||secret.length>8192)throw Error('网关配置无效');
 return {port,session,key,secret,autoReconnect:input.autoReconnect===undefined?old.autoReconnect===true:input.autoReconnect===true};
}
function authenticated(raw,mac,algorithm,secret){
 if(algorithm!=='sha512'||typeof mac!=='string'||!/^[a-f0-9]{128}$/i.test(mac))return false;
 return crypto.timingSafeEqual(Buffer.from(mac,'hex'),crypto.createHmac('sha512',secret).update(raw).digest());
}
function mediaPath(value){
 if(typeof value!=='string'||value.length>2048)return '';
 try{const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)return '';
 const p=u.pathname;if(!/^\/api\/files\/[A-Za-z0-9_@.%-]+(?:\/[A-Za-z0-9_@.%-]+)*$/.test(p))return '';
 for(const segment of p.split('/').slice(3)){const s=decodeURIComponent(segment);if(!s||s==='.'||s==='..'||!/^[A-Za-z0-9_@.-]+$/.test(s))return '';}return p;
 }catch{return '';}
}
const direct=id=>toJid(id,'c.us');
function extract(event,session){
 const p=event?.payload;
 if(event?.session===session&&event.event==='call.received'){const row=callRecord(p,'c.us');return row?[row]:[];}
 if(event?.session!==session||event.event!=='message'||p?.fromMe!==false||typeof p.id!=='string'||(!p.hasMedia&&typeof p.body!=='string'))return [];
 const sender=fromJid(p.from,'c.us');if(!sender||!Number.isFinite(Number(p.timestamp)))return [];
 const file=p.hasMedia?mediaPath(p.media?.url):'',body=String(p.body||'');
 const attachment=file?{provider:'gateway',path:file,...(['audio','ptt','voice'].includes(p.type)?{kind:'audio'}:['image','video','document','sticker'].includes(p.type)?{kind:p.type}:{}),mime:String(p.media?.mimetype||'application/octet-stream').slice(0,100),name:String(p.media?.filename||'attachment').slice(0,120),caption:body.slice(0,4096)}:null;
 return [{id:p.id.slice(0,256),from:sender,name:String(p._data?.notifyName||sender).slice(0,200),text:body.slice(0,8192),timestamp:Number(p.timestamp)*1000,phoneNumber:phoneFromJid(p.from),referral:referral(p.referral||p._data?.referral)||nativeReferral(p._data?.message),...(attachment?{attachment}:{})}];
}
async function call(g,path,options={},fetchImpl=globalThis.fetch){
 const headers={'X-Api-Key':g.key,...options.headers};
 return fetchImpl('http://127.0.0.1:'+g.port+path,{...options,headers,redirect:'error',signal:AbortSignal.timeout(options.timeout||15000)});
}
async function status(g,fetchImpl){
 const r=await call(g,'/api/sessions/'+encodeURIComponent(g.session),{},fetchImpl);
 if(!r.ok){await discardBody(r);return {ok:false,status:r.status,state:'unavailable'};}
 const d=await r.json();return {ok:d.status==='WORKING',state:String(d.status||'unknown'),name:String(d.me?.pushName||''),number:String(d.me?.id||'')};
}
async function action(g,command,callback,fetchImpl){
 const name=encodeURIComponent(g.session);
 if(command==='create'){
  const r=await call(g,'/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:g.session,start:true,config:{webhooks:[{url:callback,events:['message','call.received'],hmac:{key:g.secret}}]}})},fetchImpl);
  await discardBody(r);return {ok:r.ok,status:r.status};
 }
 if(!['start','restart','stop','logout'].includes(command))throw Error('操作无效');
 const r=await call(g,'/api/sessions/'+name+'/'+command,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'},fetchImpl);await discardBody(r);return {ok:r.ok,status:r.status};
}
async function qr(g,fetchImpl){
 const r=await call(g,'/api/'+encodeURIComponent(g.session)+'/auth/qr',{headers:{Accept:'image/png'}},fetchImpl);
 if(!r.ok||!r.body||!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||'')){await discardBody(r);throw Error('二维码暂不可用');}
 let n=0;const chunks=[];for await(const c of r.body){n+=c.length;if(n>1024*1024)throw Error('二维码过大');chunks.push(Buffer.from(c));}
 const bytes=Buffer.concat(chunks);if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('二维码格式无效');return bytes;
}
async function send(g,phone,text,fetchImpl,asset=null){
 const chatId=direct(phone);if(!chatId)throw Error('无效客户地址');
 const endpoint=asset?{image:'sendImage',video:'sendVideo',document:'sendFile'}[asset.kind]:'sendText';if(!endpoint)throw Error('不支持的素材类型');
 const payload=asset?{session:g.session,chatId,caption:text,file:{mimetype:asset.mime,filename:asset.name,data:Buffer.from(asset.data).toString('base64')},...(asset.kind==='video'?{convert:false}: {})}:{session:g.session,chatId,text};
 const r=await call(g,'/api/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),timeout:asset?90000:15000},fetchImpl);
 if(!r.ok){await discardBody(r);return {ok:false,status:r.status};}
 const d=await r.json();return {ok:true,id:typeof d.id==='string'?d.id:typeof d.id?._serialized==='string'?d.id._serialized:''};
}
async function download(g,asset,fetchImpl,maxBytes=MAX){
 const limit=mediaLimit(maxBytes);
 const p=mediaPath('http://localhost'+asset.path);if(!p||p!==asset.path)throw Error('无效附件地址');
 const r=await call(g,p,{timeout:30000},fetchImpl);if(!r.ok||!r.body||Number(r.headers.get('content-length'))>limit){await discardBody(r);throw Error('附件不可用');}
 return readAttachment(r.body,r.headers.get('content-type')||asset.mime,asset.name,limit);
}
function compose(g){
 // JSON is valid YAML. Use a fixed, local-only API binding and a named persistent volume.
 const name='automsg-waha-'+g.port;
 return {name,services:{waha:{image:'devlikeapro/waha:latest',restart:'unless-stopped',ports:['127.0.0.1:'+g.port+':3000'],environment:{WAHA_API_KEY:g.key,WHATSAPP_DEFAULT_ENGINE:'WEBJS',WAHA_DASHBOARD_ENABLED:'false',WHATSAPP_SWAGGER_ENABLED:'false'},volumes:['sessions:/app/.sessions'] }},volumes:{sessions:{}}};
}
module.exports={validate,authenticated,extract,status,action,qr,send,compose,mediaPath,direct,download};
