'use strict';
// Loaded by the native base host; VLESS uses an isolated authenticated local bridge.
// Do not load proxy dependencies for accounts using the system network.
function standardTransport(value){
 const {ProxyAgent,fetch}=require('undici');
 const u=new URL(value),socks=u.protocol.startsWith('socks5');
 const ws=new URL(u.href);if(socks)ws.protocol='socks5h:';
 const http=new URL(u.href);if(socks)http.protocol='socks5:';
 const agent=socks?new (require('socks-proxy-agent').SocksProxyAgent)(ws.href):new (require('https-proxy-agent').HttpsProxyAgent)(ws.href);
 let dispatcher;
 try{dispatcher=new ProxyAgent(http.href);}catch(e){agent.destroy();throw e;}
 const transport={agent,dispatcher,closed:false,fetch:(url,opts={})=>{
  if(transport.closed)return Promise.reject(Error('代理连接已关闭'));
  return fetch(url,{...opts,dispatcher,redirect:'error'});
 },close:()=>{
  if(transport.closed)return;transport.closed=true;
  try{agent.destroy();}finally{void dispatcher.destroy().catch(()=>{});}
 }};
 return transport;
}
function createTransport(value,{xrayRuntime}={}){
 if(!String(value).startsWith('vless://'))return standardTransport(value);
 require('./vless.cjs').parseVless(value);
 return Promise.resolve().then(async()=>require('./xray-client.cjs').startXray(value,xrayRuntime?{binary:await xrayRuntime.ensure()}:undefined)).then(bridge=>{
  let transport;
  try{transport=standardTransport(bridge.url);}catch(e){bridge.close();throw e;}
  const close=transport.close;transport.close=()=>{if(transport.closed)return;try{close();}finally{bridge.close();}};
  const exited=()=>transport.close();
  bridge.child.once('exit',exited);bridge.child.once('error',exited);
  // The bridge can exit between startup readiness and registering listeners.
  if(bridge.child.exitCode!==null||bridge.child.signalCode!==null){
   transport.close();throw Error('VLESS 内核已退出');
  }
  return transport;
 });
}
module.exports={createTransport};
