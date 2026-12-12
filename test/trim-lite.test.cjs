'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {trim}=require('../scripts/trim-lite.cjs');
test('trim only removes declaration files from known type-only packages and preserves runtime files and notices',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-trim-'));
 try{
  const put=(name,content)=>{const file=path.join(root,'node_modules',name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);};
  const has=name=>fs.existsSync(path.join(root,'node_modules',name));
  put('@types/node/package.json',JSON.stringify({name:'@types/node',main:'',types:'index.d.ts'}));
  put('@types/node/index.d.ts','123');put('@types/node/nested/types.d.mts','4567');put('@types/node/LICENSE','license');
  put('@types/node/runtime.js','keep');put('@types/node/node_modules/other/index.d.ts','keep');
  put('undici-types/package.json',JSON.stringify({name:'undici-types',types:'index.d.ts'}));put('undici-types/index.d.cts','89');
  put('other/index.d.ts','keep');put('other/file.js.map','keep');
  assert.deepEqual(trim(root),{files:3,bytes:9});
  for(const f of ['@types/node/index.d.ts','@types/node/nested/types.d.mts','undici-types/index.d.cts'])assert.equal(has(f),false);
  for(const f of ['@types/node/package.json','@types/node/LICENSE','@types/node/runtime.js','@types/node/node_modules/other/index.d.ts','other/index.d.ts','other/file.js.map'])assert.equal(has(f),true);
  assert.deepEqual(trim(root),{files:0,bytes:0});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('trim skips a package that declares executable entrypoints',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-trim-'));
 try{
  const dir=path.join(root,'node_modules','undici-types');fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'undici-types',exports:'./index.js'}));fs.writeFileSync(path.join(dir,'index.d.ts'),'keep');
  assert.deepEqual(trim(root),{files:0,bytes:0});assert.equal(fs.existsSync(path.join(dir,'index.d.ts')),true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
