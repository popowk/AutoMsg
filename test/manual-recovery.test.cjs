'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {createManualRecovery,idsFor}=require('../src/manual-recovery.cjs');
const id=n=>n.toString(16).padStart(32,'0');
test('reconcile scans all existing accounts including archived databases, preserves every existing reply state and creates no empty accounts',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-manual-'));let a,b;
 try{
  const one=path.join(root,'messages.sqlite'),two=path.join(root,'messages-12345.sqlite'),empty=path.join(root,'messages-54321.sqlite');
  a=new DatabaseSync(one);b=new DatabaseSync(two);
  for(const db of [a,b])db.exec('PRAGMA journal_mode=WAL; CREATE TABLE outgoing(id TEXT PRIMARY KEY,state TEXT)');
  a.prepare('INSERT INTO outgoing VALUES(?,?)').run(id(1),'sending');a.prepare('INSERT INTO outgoing VALUES(?,?)').run(id(2),'uncertain');
  b.prepare('INSERT INTO outgoing VALUES(?,?)').run(id(3),'sent');b.prepare('INSERT INTO outgoing VALUES(?,?)').run(id(4),'failed');
  const recovery=createManualRecovery(root);
  assert.deepEqual(recovery.cancelMissing([one,two,empty],[id(1),id(2),id(3),id(4),id(5),id(5)]),{released:[id(5)],retained:[id(1),id(2),id(3),id(4)]});
  assert.equal(fs.existsSync(empty),false);assert.equal(recovery.cancelled(id(1)),false);
  assert.equal(createManualRecovery(root).cancelled(id(5)),true);
  assert.deepEqual(recovery.cancelMissing([one,two],[id(5)]),{released:[id(5)],retained:[]});
 }finally{a?.close();b?.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('reconcile fails closed on unreadable account databases and validates bounded IDs',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-manual-'));try{
  const corrupt=path.join(root,'messages.sqlite');fs.writeFileSync(corrupt,'corrupt database');
  const recovery=createManualRecovery(root);assert.throws(()=>recovery.cancelMissing([corrupt],[id(1)]));
  assert.equal(recovery.cancelled(id(1)),false);assert.equal(fs.existsSync(path.join(root,'manual-recovery.sqlite')),false);
  assert.throws(()=>idsFor(['not-an-id']));assert.throws(()=>idsFor(Array.from({length:65},(_,n)=>id(n))));
  assert.deepEqual(idsFor([id(1),id(1)]),[id(1)]);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
