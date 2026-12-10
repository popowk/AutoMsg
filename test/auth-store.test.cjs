'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createAuthStore}=require('../src/auth-store.cjs');
test('native credential migration, key roundtrip and fail closed',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-auth-'));const key=crypto.randomBytes(32);
 const vault={available:()=>true,encrypt:raw=>{const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);const bytes=Buffer.concat([c.update(raw),c.final()]);return Buffer.concat([iv,c.getAuthTag(),bytes]);},decrypt:bytes=>{const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(12,28));return Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString();}};
 const lib={BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({secret:'new'})};
 try{
 fs.writeFileSync(path.join(folder,'creds.json'),JSON.stringify({secret:'legacy-token'}));
 let a=createAuthStore(folder,lib,vault);assert.equal(a.state.creds.secret,'legacy-token');assert.ok(!fs.readFileSync(path.join(folder,'creds.json'),'utf8').includes('legacy-token'));
 await a.state.keys.set({session:{'123:4@s.whatsapp.net':'private-key'}});a.state.creds.secret='updated';await a.saveCreds();
 a=createAuthStore(folder,lib,vault);assert.equal(a.state.creds.secret,'updated');assert.equal((await a.state.keys.get('session',['123:4@s.whatsapp.net']))['123:4@s.whatsapp.net'],'private-key');
 await a.state.keys.set({session:{'123:4@s.whatsapp.net':null}});assert.equal((await a.state.keys.get('session',['123:4@s.whatsapp.net']))['123:4@s.whatsapp.net'],null);
 assert.throws(()=>createAuthStore(folder,lib,{available:()=>false}),/安全存储/);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
