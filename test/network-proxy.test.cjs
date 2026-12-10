'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateProxy,publicProxy,detectExit}=require('../src/network-proxy.cjs');
const {createNative}=require('../src/native.cjs'),{EventEmitter}=require('node:events'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('proxy validates and redacts credentials',async()=>{
 const value=validateProxy({networkMode:'proxy',networkProxy:'socks5://user:pass@127.0.0.1:1080'});
 assert.equal(publicProxy(value).networkProxyLabel,'socks5://127.0.0.1:1080');assert.equal(validateProxy({networkMode:'proxy'},value),value);assert.equal(validateProxy({networkMode:'system'},value),'');
 for(const url of ['ftp://host','socks5://host','http://host/path','http://host/?q=x'])assert.throws(()=>validateProxy({networkMode:'proxy',networkProxy:url}));
 const d=await detectExit(async url=>{assert.equal(url,'https://ipwho.is/');return {ok:true,json:async()=>({success:true,ip:'203.0.113.1',country_code:'US',city:'Example'})};});assert.equal(d.country,'US');
 assert.equal((await detectExit(async()=>{throw Error('offline')})).ok,false);
});
test('native uses independent websocket and media agents and closes on stop',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-proxy-')),ev=new EventEmitter();let config,closed=0;
 const transport={agent:{},dispatcher:{},close:()=>closed++};
 const lib={default:options=>{config=options;return {ev,end(){}};},useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
 const n=createNative({root,load:async()=>lib,network:()=>transport,onMessage:()=>{}});
 try{await n.start('12345');assert.equal(config.agent,transport.agent);assert.equal(config.fetchAgent,transport.dispatcher);assert.equal(n.canConfigure('12345'),false);n.stop('12345');assert.equal(closed,1);assert.equal(n.canConfigure('12345'),true);}
 finally{n.close();fs.rmSync(root,{recursive:true,force:true});}
});
