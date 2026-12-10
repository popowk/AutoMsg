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
