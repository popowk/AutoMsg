'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {migrate,createAccounts}=require('../src/accounts.cjs');
test('legacy migration and separate account databases and signature routing',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-accounts-'));
 let config=migrate({rules:[],whatsapp:{phone:'12345',version:'v25.0',token:'a',secret:'secret-a',verifyToken:'verify-a',enabled:false}});
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v});
 try{
  assert.equal(config.accounts[0].legacy,true);
  accounts.put({phone:'67890',version:'v25.0',token:'b',secret:'secret-b',verifyToken:'verify-b',enabled:false,label:'Second'},'');
  assert.equal(accounts.list().length,2);assert.equal(accounts.list()[0].token,undefined);
  assert.throws(()=>accounts.put({phone:'67890',version:'v25.0'},'12345'));
  const msg=phone=>({field:'messages',value:{metadata:{phone_number_id:phone},messages:[{id:'same-id',from:'123456789',timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:'hello'}}]}});
  const raw=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[msg('12345'),msg('67890')]}]}));
  const sign=secret=>'sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex');
  assert.equal(accounts.receive(raw,sign('wrong')),false);
  assert.equal(accounts.receive(raw,sign('secret-a')),true);
  assert.equal(accounts.service('12345').summary().messages.length,1);
  assert.equal(accounts.service('67890').summary().messages.length,0);
  assert.equal(accounts.receive(raw,sign('secret-b')),true);
  assert.equal(accounts.service('67890').summary().messages.length,1);
  assert.equal(accounts.challenge('verify-b'),true);
  assert.equal(fs.existsSync(path.join(dir,'messages.sqlite')),true);
  assert.equal(fs.existsSync(path.join(dir,'messages-67890.sqlite')),true);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('exit probes release isolated transports and never fall back to direct networking',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-probe-')),created=[],direct=[];
 let config={rules:[],accounts:[],proxyProfiles:[]},fail=false,broken=false;
 const proxy='http://127.0.0.1:7890/';
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,
  fetchImpl:async url=>{direct.push(url);throw Error('unexpected direct request');},
  transportFactory:url=>{
   if(broken)throw Error('proxy init failure');
   const t={url,closed:0,requests:[],fetch:async url=>{t.requests.push(url);if(fail)throw Error('proxy offline');return {ok:true,json:async()=>url.includes('ipwho.is')?{success:true,ip:'203.0.113.1',country_code:'US'}:{id:'12345'}};},close:()=>{t.closed++;}};
   created.push(t);return t;
  }});
 try{
  accounts.put({phone:'12345',version:'v25.0',token:'a',secret:'secret-a',verifyToken:'verify-a',enabled:false,networkMode:'proxy',networkProxy:proxy});
  assert.equal((await accounts.check('12345')).ok,true);
  assert.equal((await accounts.networkCheck('12345')).country,'US');
  assert.equal(created.length,2);assert.equal(created[0].closed,0);assert.equal(created[1].closed,1);
  fail=true;assert.deepEqual(await accounts.networkCheck('12345'),{ok:false,mode:'proxy'});
  assert.equal(created[2].closed,1);
  broken=true;assert.deepEqual(await accounts.networkCheck('12345'),{ok:false,mode:'proxy'});
  assert.equal(direct.length,0);
  broken=false;fail=false;
  const {id}=accounts.proxyAdd({label:'US',url:proxy});
  assert.equal((await accounts.proxyCheck(id)).ok,true);assert.equal(created[3].closed,1);
  accounts.archive('12345',true);assert.equal(created[0].closed,1);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
 assert.ok(created.every(t=>t.closed===1));
});
