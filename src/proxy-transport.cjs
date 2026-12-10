'use strict';
// Only loaded by the packaged main process; never by a hot runtime outside app.asar.
const {HttpsProxyAgent}=require('https-proxy-agent'),{SocksProxyAgent}=require('socks-proxy-agent'),{ProxyAgent,fetch}=require('undici');
function createTransport(value){
 const u=new URL(value),socks=u.protocol.startsWith('socks5');
 const ws=new URL(u.href);if(socks)ws.protocol='socks5h:';
 const http=new URL(u.href);if(socks)http.protocol='socks5:';
 const agent=socks?new SocksProxyAgent(ws.href):new HttpsProxyAgent(ws.href);
 let dispatcher;
 try{dispatcher=new ProxyAgent(http.href);}catch(e){agent.destroy();throw e;}
 return {agent,dispatcher,fetch:(url,opts={})=>fetch(url,{...opts,dispatcher,redirect:'error'}),close:()=>{agent.destroy();void dispatcher.destroy().catch(()=>{});}};
}
module.exports={createTransport};
