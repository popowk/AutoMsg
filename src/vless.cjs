'use strict';
const net=require('node:net');
function parseVless(raw){
 const fail=()=>{throw Error('VLESS 节点格式或传输参数不支持');};
 if(typeof raw!=='string'||raw.length>8192||/[\r\n\t]/.test(raw))fail();
 let u;try{u=new URL(raw);}catch{fail();}
 if(u.protocol!=='vless:'||u.password||!u.hostname||!u.port||Number(u.port)<1||Number(u.port)>65535||!['','/'].includes(u.pathname))fail();
 const id=u.username;if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))fail();
 const allowed=new Set(['type','security','encryption','flow','sni','fp','pbk','sid','spx','host','path','serviceName','alpn','mode','headerType','allowInsecure','insecure']);
 const seen=new Set();for(const [k,v] of u.searchParams){if(!allowed.has(k)||seen.has(k)||v.length>2048||/[\r\n\0]/.test(v))fail();seen.add(k);}
 const p=k=>u.searchParams.get(k)||'',types={tcp:'raw',raw:'raw',ws:'ws',grpc:'grpc',xhttp:'xhttp',httpupgrade:'httpupgrade'},type=p('type')||'tcp',network=Object.hasOwn(types,type)?types[type]:null,security=p('security')||'none';
 if(!['','0','false'].includes(p('allowInsecure'))||!['','0','false'].includes(p('insecure')))fail();
 if(!network||!['none','tls','reality'].includes(security)||!['','none'].includes(p('encryption'))||!['','none'].includes(p('headerType')))fail();
 const flow=p('flow');if(flow&&!(flow==='xtls-rprx-vision'&&network==='raw'&&security!=='none'))fail();
 const address=u.hostname.replace(/^\[|\]$/g,'');
 if(!net.isIP(address)&&!/^[a-z0-9.-]+$/i.test(address))fail();
 const streamSettings={network,security};
 if(security==='tls')streamSettings.tlsSettings={serverName:p('sni')||address,allowInsecure:false,...(p('fp')?{fingerprint:p('fp')}:{}) ,...(p('alpn')?{alpn:p('alpn').split(',')}:{})};
 if(security==='reality'){
  if(!p('sni')||!/^[A-Za-z0-9_-]{43}$/.test(p('pbk'))||! /^(?:[0-9a-f]{2}){0,8}$/i.test(p('sid')))fail();
  streamSettings.realitySettings={serverName:p('sni'),fingerprint:p('fp')||'chrome',publicKey:p('pbk'),shortId:p('sid'),spiderX:p('spx')||'/'};
 }
 if(network==='ws')streamSettings.wsSettings={path:p('path')||'/',...(p('host')?{headers:{Host:p('host')}}:{})};
 if(network==='grpc'){if(p('mode')&&!['gun','multi'].includes(p('mode')))fail();streamSettings.grpcSettings={serviceName:p('serviceName'),multiMode:p('mode')==='multi'};}
 if(network==='xhttp'){if(p('mode')&&!['auto','packet-up','stream-up','stream-one'].includes(p('mode')))fail();streamSettings.xhttpSettings={path:p('path')||'/',host:p('host'),mode:p('mode')||'auto'};}
 if(network==='httpupgrade')streamSettings.httpupgradeSettings={path:p('path')||'/',host:p('host')};
 return {url:u.href,outbound:{protocol:'vless',settings:{vnext:[{address,port:Number(u.port),users:[{id,encryption:'none',...(flow?{flow}:{})}]}]},streamSettings}};
}
module.exports={parseVless};
