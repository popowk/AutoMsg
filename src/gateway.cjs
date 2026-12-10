'use strict';
const crypto=require('node:crypto');
function validate(input,old={}){
 const port=Number(input.port||3000),session=String(input.session||'default').trim(),key=String(input.key||old.key||''),secret=String(input.gatewaySecret||old.secret||'');
 if(!Number.isInteger(port)||port<1||port>65535||port===8765||!/^[A-Za-z0-9_-]{1,64}$/.test(session)||!key||key.length>8192||secret.length<16||secret.length>8192)throw Error('网关配置无效');
 return {port,session,key,secret,autoReconnect:input.autoReconnect===undefined?old.autoReconnect===true:input.autoReconnect===true};
}
function authenticated(raw,mac,algorithm,secret){
 if(algorithm!=='sha512'||typeof mac!=='string'||!/^[a-f0-9]{128}$/i.test(mac))return false;
 return crypto.timingSafeEqual(Buffer.from(mac,'hex'),crypto.createHmac('sha512',secret).update(raw).digest());
}
function extract(event,session){
 const p=event?.payload;
 if(event?.session!==session||event.event!=='message'||p?.fromMe!==false||typeof p.id!=='string'||typeof p.body!=='string'||p.hasMedia===true)return [];
 const from=/^(\d{5,20})@c\.us$/.exec(p.from||'');
 if(!from||!Number.isFinite(Number(p.timestamp)))return [];
 return [{id:p.id.slice(0,256),from:from[1],name:String(p._data?.notifyName||from[1]).slice(0,200),text:p.body.slice(0,8192),timestamp:Number(p.timestamp)*1000}];
}
async function call(g,path,options={},fetchImpl=globalThis.fetch){
 const headers={'X-Api-Key':g.key,...options.headers};
 return fetchImpl('http://127.0.0.1:'+g.port+path,{...options,headers,redirect:'error',signal:AbortSignal.timeout(15000)});
}
async function status(g,fetchImpl){
 const r=await call(g,'/api/sessions/'+encodeURIComponent(g.session),{},fetchImpl);
 if(!r.ok)return {ok:false,status:r.status,state:'unavailable'};
 const d=await r.json();return {ok:d.status==='WORKING',state:String(d.status||'unknown'),name:String(d.me?.pushName||''),number:String(d.me?.id||'')};
}
async function action(g,command,callback,fetchImpl){
 const name=encodeURIComponent(g.session);
 if(command==='create'){
  const r=await call(g,'/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:g.session,start:true,config:{webhooks:[{url:callback,events:['message'],hmac:{key:g.secret}}]}})},fetchImpl);
  return {ok:r.ok,status:r.status};
 }
 if(!['start','restart','stop','logout'].includes(command))throw Error('操作无效');
 const r=await call(g,'/api/sessions/'+name+'/'+command,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'},fetchImpl);return {ok:r.ok,status:r.status};
}
async function qr(g,fetchImpl){
 const r=await call(g,'/api/'+encodeURIComponent(g.session)+'/auth/qr',{headers:{Accept:'image/png'}},fetchImpl);
 if(!r.ok||!r.body||!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||''))throw Error('二维码暂不可用');
 let n=0;const chunks=[];for await(const c of r.body){n+=c.length;if(n>1024*1024)throw Error('二维码过大');chunks.push(Buffer.from(c));}
 const bytes=Buffer.concat(chunks);if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('二维码格式无效');return bytes;
}
async function send(g,phone,text,fetchImpl){
 const r=await call(g,'/api/sendText',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:g.session,chatId:phone+'@c.us',text})},fetchImpl);
 if(!r.ok)return {ok:false,status:r.status};
 const d=await r.json();return {ok:true,id:typeof d.id==='string'?d.id:typeof d.id?._serialized==='string'?d.id._serialized:''};
}
function compose(g){
 // JSON is valid YAML. Use a fixed, local-only API binding and a named persistent volume.
 const name='automsg-waha-'+g.port;
 return {name,services:{waha:{image:'devlikeapro/waha:latest',restart:'unless-stopped',ports:['127.0.0.1:'+g.port+':3000'],environment:{WAHA_API_KEY:g.key,WHATSAPP_DEFAULT_ENGINE:'WEBJS',WAHA_DASHBOARD_ENABLED:'false',WHATSAPP_SWAGGER_ENABLED:'false'},volumes:['sessions:/app/.sessions'] }},volumes:{sessions:{}}};
}
module.exports={validate,authenticated,extract,status,action,qr,send,compose};
