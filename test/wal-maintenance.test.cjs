'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {maintainWal}=require('../src/sql.cjs');
test('idle WAL maintenance reclaims the journal without deleting messages',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-wal-')),file=path.join(root,'messages.sqlite'),db=new DatabaseSync(file);
 try{
  db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE messages(id INTEGER PRIMARY KEY,body TEXT); INSERT INTO messages VALUES(1,'keep me');");
  assert.ok(fs.statSync(file+'-wal').size>0);assert.equal(maintainWal(db,file,1),true);
  assert.equal(fs.statSync(file+'-wal').size,0);assert.equal(db.prepare('SELECT body FROM messages').get().body,'keep me');
  db.exec("INSERT INTO messages VALUES(2,'second'); BEGIN;");
  assert.equal(maintainWal(db,file,1),false);db.exec('ROLLBACK');
  assert.equal(maintainWal(db,file,Number.MAX_SAFE_INTEGER),false);
  assert.equal(maintainWal(db,file,1),true);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,2);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('WAL maintenance defers while another connection holds an old read snapshot',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-wal-reader-')),file=path.join(root,'messages.sqlite'),writer=new DatabaseSync(file);let reader;
 try{
  writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE messages(body TEXT); INSERT INTO messages VALUES('first');");
  reader=new DatabaseSync(file,{readOnly:true});reader.exec('BEGIN');assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
  writer.exec("INSERT INTO messages VALUES('second');");
  assert.equal(maintainWal(writer,file,1),false);assert.ok(fs.statSync(file+'-wal').size>0);
  assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
  reader.exec('COMMIT');assert.equal(maintainWal(writer,file,1),true);
  assert.equal(writer.prepare('SELECT COUNT(*) AS n FROM messages').get().n,2);
 }finally{reader?.close();writer.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('missing and in-memory WAL files are safe no-ops',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-wal-none-')),db=new DatabaseSync(':memory:');
 try{assert.equal(maintainWal(db,':memory:',1),false);assert.equal(maintainWal(db,path.join(root,'missing.sqlite'),1),false);}
 finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
