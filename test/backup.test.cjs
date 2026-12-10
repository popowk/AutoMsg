'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createReception}=require('../src/whatsapp.cjs');
test('local backup merge preserves newer data and opted-out contacts',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-backup-')),file=path.join(root,'db.sqlite'),backups=path.join(root,'backups'),phone='123456789',clock=1800000000000;
 const make=()=>createReception({file,backupRoot:backups,account:'12345',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 const s=make();
 try{
  s.enqueue([{id:'a',from:phone,name:'A',text:'STOP',timestamp:clock}]);
  assert.equal(s.conversation(phone).customer.opted_out,1);assert.throws(()=>s.pause(phone,false),/退订/);
  const b=s.backups.snapshot([]);assert.equal(s.backups.list().length,1);
  s.enqueue([{id:'b',from:phone,name:'A',text:'hi',timestamp:clock+1}]);
  assert.equal(s.backups.restore(b.id).restored,0);assert.equal(s.summary().messages.length,2);
  s.backups.remove(b.id);assert.equal(s.backups.list().length,0);
 }finally{s.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('opt-in stays opted in after restart; pending messages recover without replaying sent messages',async()=>{
 const {DatabaseSync}=require('node:sqlite');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-recovery-')),file=path.join(root,'db.sqlite'),phone='123456789',clock=1800000000000;
 let calls=0;
 const make=()=>createReception({file,now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[{id:'r',intent:'hi',mode:'contains',keywords:['hi'],priority:1,reply:'hello'}],fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 let s=make();
 try{
  s.enqueue([{id:'stop',from:phone,name:'A',text:'STOP',timestamp:clock-10}]);s.enqueue([{id:'start',from:phone,name:'A',text:'START',timestamp:clock-10}]);
  assert.equal(s.conversation(phone).customer.opted_out,0);s.pause(phone,false);s.close();
  const db=new DatabaseSync(file);db.prepare("INSERT INTO messages(id,phone,name,body,received,state) VALUES(?,?,?,?,?,'pending')").run('pending',phone,'A','hi',clock);db.close();
  s=make();assert.equal(s.conversation(phone).customer.opted_out,0);s.recover();await new Promise(r=>setImmediate(r));assert.equal(calls,1);assert.equal(s.summary().messages.find(x=>x.id==='pending').state,'sent');s.close();
  s=make();s.recover();await new Promise(r=>setImmediate(r));assert.equal(calls,1);
 }finally{s.close();fs.rmSync(root,{recursive:true,force:true});}
});
