'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {size,modules,report}=require('../scripts/package-size.cjs');
test('packaging audit counts scoped dependencies and reports resources',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-size-'));
 try{
  const resources=process.platform==='darwin'?path.join(root,'Contents','Resources'):path.join(root,'resources');
  const deps=path.join(resources,'app.asar.unpacked','node_modules');
  fs.mkdirSync(path.join(deps,'@scope','large'),{recursive:true});
  fs.mkdirSync(path.join(deps,'small'),{recursive:true});
  fs.writeFileSync(path.join(deps,'@scope','large','index.js'),Buffer.alloc(2*1048576));
  fs.writeFileSync(path.join(deps,'small','index.js'),Buffer.alloc(1048576));
  fs.writeFileSync(path.join(resources,'app.asar'),Buffer.alloc(1048576));
  assert.equal(size(root),4*1048576);
  assert.deepEqual(modules(deps),[['@scope/large',2*1048576],['small',1048576]]);
  assert.match(report(root),/Total application: 4\.00 MiB/);
  assert.match(report(root),/\| @scope\/large \| 2\.00 \|/);
  assert.throws(()=>report(path.join(root,'missing')),/resources missing/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
