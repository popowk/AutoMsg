'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {cachedQuery,transaction}=require('../src/sql.cjs');
test('query cache tracks committed changes on both local and external SQLite connections',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cache-'));let a,b;
 try{
  const file=path.join(dir,'db.sqlite');a=new DatabaseSync(file);a.exec('PRAGMA journal_mode=WAL; CREATE TABLE records(value INTEGER)');b=new DatabaseSync(file);let reads=0;
  const read=cachedQuery(a,()=>{reads++;return a.prepare('SELECT COUNT(*) AS n FROM records').get().n;});
  assert.equal(read(),0);assert.equal(read(),0);assert.equal(reads,1);
  b.exec('BEGIN; INSERT INTO records VALUES (1)');assert.equal(read(),0);assert.equal(reads,1);
  b.exec('COMMIT');assert.equal(read(),1);assert.equal(read(),1);assert.equal(reads,2);
  a.exec('INSERT INTO records VALUES (2)');assert.equal(read(),2);assert.equal(reads,3);
  assert.throws(()=>transaction(a,()=>{a.exec('INSERT INTO records VALUES (3)');assert.equal(read(),3);throw Error('rollback');}),/rollback/);
  assert.equal(read(),2);assert.equal(reads,5);
 }finally{b?.close();a?.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('batch pending customer lookup matches single stop checks and excludes terminal history',()=>{
 const {pendingPhones,pendingStop}=require('../src/sql.cjs'),db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE messages(phone TEXT,body TEXT,state TEXT,received INTEGER); CREATE INDEX messages_pending_phone ON messages(phone,received) WHERE state='pending'");
  const put=db.prepare('INSERT INTO messages VALUES(?,?,?,?)');
  for(let i=0;i<1000;i++)put.run('history'+i,'STOP','sent',i);
  for(const [phone,body,state] of [['a','\u00a0STOP\u3000','pending'],['b','取消订阅','pending'],['c','stop now','pending'],['d','hello','pending'],['e','STOP','sent'],['f','\ufeffunsubscribe\u2029','pending'],['a','hello','pending']])put.run(phone,body,state,1);
  const phones=['a','b','c','d','e','f','missing'];
  assert.deepEqual([...pendingPhones(db,phones)],['a','b','c','d','f']);
  assert.deepEqual([...pendingPhones(db,phones,true)],phones.filter(phone=>pendingStop(db,phone)));
  assert.deepEqual([...pendingPhones(db,[],true)],[]);
  db.exec("UPDATE messages SET state='sent' WHERE phone='a'");
  assert.equal(pendingPhones(db,phones,true).has('a'),false);
  const plan=db.prepare("EXPLAIN QUERY PLAN SELECT 1 FROM messages WHERE phone=? AND state='pending' LIMIT 1").all('a');
  assert.ok(plan.some(row=>row.detail.includes('messages_pending_phone')));
 }finally{db.close();}
});
