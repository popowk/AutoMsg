'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createChatCache,inlineTypes,mediaRange}=require('../src/chat-cache.cjs');
test('local media cache is durable, scoped, path safe and bounded',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cache-'));
 try{const a=createChatCache(path.join(root,'a')),b=createChatCache(path.join(root,'b')),asset={data:Buffer.from('image'),mime:'image/png',name:'test'};
 assert.equal(a.put('media','../../file',asset),true);assert.deepEqual(createChatCache(path.join(root,'a')).get('media','../../file'),asset);assert.equal(b.get('media','../../file'),null);assert.equal(a.get('avatar','../../file'),null);
 assert.ok(fs.readdirSync(path.join(root,'a')).every(n=>/^[a-f0-9]{64}\.cache$/.test(n)));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('inline media supports single byte ranges and rejects executable content types',()=>{
 assert.deepEqual(mediaRange('bytes=0-2',10),{start:0,end:2});assert.deepEqual(mediaRange('bytes=-3',10),{start:7,end:9});assert.deepEqual(mediaRange('bytes=3-',10),{start:3,end:9});assert.equal(mediaRange('bytes=10-',10),false);assert.equal(mediaRange('bytes=0-1,4-5',10),false);assert.equal(inlineTypes.has('text/html'),false);assert.equal(inlineTypes.has('image/svg+xml'),false);
});

test('cache size limit removes oldest copies without touching unrelated files',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cache-limit-'));
 try{const cache=createChatCache(root,{limit:160}),asset={data:Buffer.alloc(55),mime:'image/png',name:'a'};
 cache.put('media','old',asset);const file=fs.readdirSync(root).find(x=>x.endsWith('.cache'));fs.utimesSync(path.join(root,file),new Date(1000),new Date(1000));fs.writeFileSync(path.join(root,'keep.txt'),'untouched');
 cache.put('media','new',asset);assert.equal(cache.get('media','old'),null);assert.ok(cache.get('media','new'));assert.equal(fs.readFileSync(path.join(root,'keep.txt'),'utf8'),'untouched');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
