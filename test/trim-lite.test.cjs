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

test('trim removes declaration-only assets from pinned runtime packages, not runtime code or other versions',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-trim-runtime-'));
 try{
  const put=(name,value)=>{const file=path.join(root,'node_modules',name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
  const has=name=>fs.existsSync(path.join(root,'node_modules',name));
  put('lru-cache/package.json',JSON.stringify({name:'lru-cache',version:'11.6.0',exports:{'.':{types:'./dist/index.d.ts',default:'./dist/index.js'}}}));
  put('lru-cache/dist/index.d.ts','123');put('lru-cache/dist/index.d.ts.map','4567');put('lru-cache/dist/index.js','keep');
  put('lru-cache/dist/index.js.map','debug map');put('lru-cache/LICENSE.md','keep');put('lru-cache/node_modules/inner/index.d.ts','keep');
  put('protococktail/package.json',JSON.stringify({name:'protococktail',version:'3.1058448691.0',main:'index.js'}));
  put('protococktail/index.d.mts','89');put('protococktail/schema.json','keep');put('protococktail/index.js','keep');
  put('protobufjs/package.json',JSON.stringify({name:'protobufjs',version:'7.6.7',main:'index.js'}));put('protobufjs/index.d.ts','keep');
  assert.deepEqual(trim(root),{files:4,bytes:18});
  for(const name of ['lru-cache/dist/index.d.ts','lru-cache/dist/index.d.ts.map','lru-cache/dist/index.js.map','protococktail/index.d.mts'])assert.equal(has(name),false,name);
  for(const name of ['lru-cache/dist/index.js','lru-cache/LICENSE.md','lru-cache/node_modules/inner/index.d.ts','protococktail/schema.json','protococktail/index.js','protobufjs/index.d.ts'])assert.equal(has(name),true,name);
  assert.deepEqual(trim(root),{files:0,bytes:0});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('staged dependency cleanup respects exact versions, notices and symlink boundaries',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-package-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'node_modules','thread-stream');
 fs.mkdirSync(path.join(dir,'test'),{recursive:true});
 const write=v=>fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'thread-stream',version:v}));
 for(const file of ['index.js','test/example.js','test/LICENSE'])fs.writeFileSync(path.join(dir,file),'data');
 fs.symlinkSync(dir,path.join(dir,'test','linked'));
 write('4.0.0');assert.equal(trim(root).files,0);
 write('3.2.0');assert.deepEqual(trim(root),{files:1,bytes:4});
 assert.ok(!fs.existsSync(path.join(dir,'test/example.js')));
 for(const file of ['index.js','test/LICENSE','test/linked/index.js'])assert.equal(fs.readFileSync(path.join(dir,file),'utf8'),'data');
 assert.equal(trim(root).files,0);
});
