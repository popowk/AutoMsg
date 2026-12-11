'use strict';
const {parseVless}=require('./vless.cjs');
function validateProxy(input,previous=''){
 if(input.networkMode===undefined)return previous;
 if(input.networkMode==='system')return '';
 if(input.networkMode!=='proxy')throw Error('无效网络模式');
 const raw=typeof input.networkProxy==='string'?input.networkProxy.trim():'';
 if(!raw){if(previous)return previous;throw Error('请输入代理地址');}
 if(raw.startsWith('vless://'))return parseVless(raw).url;
 if(raw.length>1024)throw Error('代理地址过长');
 let u;try{u=new URL(raw);}catch{throw Error('代理地址格式无效');}
 if(!['http:','https:','socks5:','socks5h:'].includes(u.protocol)||!u.hostname||u.search||u.hash||!['','/'].includes(u.pathname))throw Error('仅支持 HTTP、HTTPS、SOCKS5、VLESS 代理地址');
 if(u.protocol.startsWith('socks5')&&!u.port)throw Error('SOCKS5 需要指定端口');
 if(u.password&&!u.username)throw Error('请输入代理用户名');
 return u.href;
}
function publicProxy(value){
 if(!value)return {networkMode:'system',networkProxyLabel:''};
 try{const u=new URL(value);return {networkMode:'proxy',networkProxyLabel:u.protocol+'//'+u.host};}catch{return {networkMode:'proxy',networkProxyLabel:'配置无效'};}
}
async function detectExit(fetchImpl){
 const started=Date.now();
 try{
  const r=await fetchImpl('https://ipwho.is/',{signal:AbortSignal.timeout(12000),redirect:'error'});
  if(!r.ok)return {ok:false};
  const d=await r.json();if(d.success!==true||typeof d.ip!=='string'||typeof d.country_code!=='string')return {ok:false};
  return {ok:true,latencyMs:Date.now()-started,ip:d.ip.slice(0,64),country:d.country_code.slice(0,8),region:String(d.region||'').slice(0,100),city:String(d.city||'').slice(0,100),isp:String(d.connection?.isp||'').slice(0,100)};
 }catch{return {ok:false};}
}
module.exports={validateProxy,publicProxy,detectExit};
