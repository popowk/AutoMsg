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
