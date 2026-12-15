'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createIngestSpool}=require('../src/ingest-spool.cjs'),{keyVault}=require('../scripts/lite-host.cjs');
test('encrypted spool rejects corrupt or wrong-account data and oversized batches without overwriting existing recovery',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-ingest-spool-')),key=crypto.randomBytes(32),vault=keyVault(key),file=path.join(root,'.ingest-v1');
 const spool=createIngestSpool(root,vault,'12345'),row={id:'a',from:'123456789',text:'private text',timestamp:1800000000000};
 try{
  assert.deepEqual(spool.read(),[]);spool.write([[row]]);const saved=fs.readFileSync(file);
  assert.deepEqual(spool.read(),[[row]]);assert.throws(()=>createIngestSpool(root,vault,'67890').read());
  assert.throws(()=>spool.write([Array.from({length:401},()=>row)]));assert.deepEqual(fs.readFileSync(file),saved);
  fs.writeFileSync(file,'broken');assert.throws(()=>spool.read());assert.equal(fs.readFileSync(file,'utf8'),'broken');
 }finally{key.fill(0);fs.rmSync(root,{recursive:true,force:true});}
});
