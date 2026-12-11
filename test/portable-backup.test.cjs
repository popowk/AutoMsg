'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs'),{seal,open}=require('../src/portable-backup.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('password protected transfer to empty account, historical tasks never replay',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-portable-')),clock=1800000000000,phone='123456789';
 const create=id=>createReception({file:':memory:',backupRoot:path.join(root,id),account:id,now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 const a=create('source'),b=create('target');
 try{a.enqueue([{id:'m1',from:phone,name:'Customer',text:'hello',timestamp:clock}]);
 const data=a.backups.portableData([]),bytes=await seal(data,'password123');assert.ok(!bytes.includes(Buffer.from('Customer')));
 await assert.rejects(open(bytes,'wrongpass'),/密码错误/);
 const result=b.backups.importData(await open(bytes,'password123'));assert.ok(result.inserted>=2);assert.equal(b.conversation(phone).customer.paused,1);assert.equal(b.unreadCount().messages,0);assert.throws(()=>b.backups.importData(data),/空白/);
 }finally{a.close();b.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('portable restore rolls back all tables on invalid late row',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-portable-rollback-')),clock=1800000000000;
 const create=id=>createReception({file:':memory:',backupRoot:path.join(root,id),account:id,now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 const a=create('a'),b=create('b');
 try{a.enqueue(Array.from({length:500},(_,i)=>({id:'m'+i,from:'123456789',name:'Customer',text:'hello',timestamp:clock})));
 const data=a.backups.portableData([]);data.tables.quick_replies.push({id:'bad',title:'',body:42});
 assert.throws(()=>b.backups.importData(data));assert.equal(b.conversation('123456789'),null);assert.equal(b.unreadCount().messages,0);
 data.tables.quick_replies=[];const result=b.backups.importData(data);assert.equal(result.inserted,501);assert.equal(b.stats().all.messages,500);
 }finally{a.close();b.close();fs.rmSync(root,{recursive:true,force:true});}
});
