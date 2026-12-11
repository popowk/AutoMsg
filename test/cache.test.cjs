'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),{cachedQuery}=require('../src/sql.cjs');
test('aggregate cache is invalidated after mutations and scoped to connection',()=>{
 const a=new DatabaseSync(':memory:'),b=new DatabaseSync(':memory:');
 try{for(const db of [a,b])db.exec('CREATE TABLE sample(x INTEGER)');
 let calls=0;const count=cachedQuery(a,()=>{calls++;return a.prepare('SELECT COUNT(*) AS n FROM sample').get().n;});
 assert.equal(count(),0);assert.equal(count(),0);assert.equal(calls,1);
 b.exec('INSERT INTO sample VALUES(1)');assert.equal(count(),0);assert.equal(calls,1);
 a.exec('INSERT INTO sample VALUES(1)');assert.equal(count(),1);assert.equal(calls,2);
 a.exec('BEGIN; DELETE FROM sample; ROLLBACK');assert.equal(count(),1);
 a.exec('DELETE FROM sample');assert.equal(count(),0);
 }finally{a.close();b.close();}
});
