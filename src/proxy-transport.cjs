'use strict';
// Loaded by the native base host; VLESS uses an isolated authenticated local bridge.
const {HttpsProxyAgent}=require('https-proxy-agent'),{SocksProxyAgent}=require('socks-proxy-agent'),{ProxyAgent,fetch}=require('undici');
function standardTransport(value){
 const u=new URL(value),socks=u.protocol.startsWith('socks5');
 const ws=new URL(u.href);if(socks)ws.protocol='socks5h:';
 const http=new URL(u.href);if(socks)http.protocol='socks5:';
 const agent=socks?new SocksProxyAgent(ws.href):new HttpsProxyAgent(ws.href);
 let dispatcher;
 try{dispatcher=new ProxyAgent(http.href);}catch(e){agent.destroy();throw e;}
 return {agent,dispatcher,fetch:(url,opts={})=>fetch(url,{...opts,dispatcher,redirect:'error'}),close:()=>{agent.destroy();void dispatcher.destroy().catch(()=>{});}};
}
function createTransport(value){
 if(!String(value).startsWith('vless://'))return standardTransport(value);
 return require('./xray-client.cjs').startXray(value).then(bridge=>{
  let transport;
  try{transport=standardTransport(bridge.url);}catch(e){bridge.close();throw e;}
  const close=transport.close;transport.closed=false;transport.close=()=>{if(transport.closed)return;transport.closed=true;close();bridge.close();};
  bridge.child.once('exit',()=>transport.close());
  return transport;
 });
}
module.exports={createTransport};
