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
