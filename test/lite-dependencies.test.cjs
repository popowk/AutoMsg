'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {liteManifest,graph}=require('../scripts/lite-dependencies.cjs');
const pkg={name:'automsg',version:'0.1.99',private:true,scripts:{test:'node --test'},dependencies:{baileys:'7.2.0',qrcode:'1.5.4'}};
const lock={name:'automsg',version:'0.1.1',lockfileVersion:3,packages:{'':{name:'automsg',version:'0.1.1',dependencies:{qrcode:'1.5.4',baileys:'7.2.0'}},'node_modules/qrcode':{version:'1.5.4',integrity:'sha512-q'},'node_modules/baileys':{version:'7.2.0',integrity:'sha512-b'}}};
test('Lite manifest preserves exactly the resolved dependency graph without copying development commands',()=>{
 const out=liteManifest(pkg,lock);
 assert.equal(out.manifest.name,'automsg-lite');assert.equal(out.manifest.version,pkg.version);
 assert.deepEqual(out.manifest.dependencies,pkg.dependencies);assert.equal(out.manifest.scripts,undefined);
 assert.equal(out.lock.name,out.manifest.name);assert.equal(out.lock.version,out.manifest.version);assert.equal(out.lock.packages[''].version,out.manifest.version);
 assert.deepEqual(graph(out.lock),graph(lock));assert.equal(lock.packages[''].version,'0.1.1');
});
test('dependency graph is independent of release number and sorted by package path',()=>{
 const next={...lock,version:'0.1.100',packages:{...lock.packages,'':{...lock.packages[''],version:'0.1.100'}}};
 assert.deepEqual(graph(next),graph(lock));assert.equal(graph(lock)[0][0],'node_modules/baileys');
 const changed={...next,packages:{...next.packages,'node_modules/qrcode':{version:'1.5.5'}}};
 assert.notDeepEqual(graph(changed),graph(lock));
});
test('stale, unsupported or incomplete locks are rejected',()=>{
 assert.throws(()=>liteManifest({...pkg,dependencies:{baileys:'7.2.1'}},lock),/does not match/);
 assert.throws(()=>liteManifest({...pkg,engines:{node:'26.x'}},lock),/engines/);
 assert.throws(()=>liteManifest(pkg,{...lock,lockfileVersion:2}),/version 3/);
 assert.throws(()=>liteManifest(pkg,{lockfileVersion:3,packages:{}}),/version 3/);
});
