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

test('received media is prefetched once and remains playable after restart while offline',async()=>{
 const {createReception}=require('../src/whatsapp.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-media-prefetch-'));
 const file=path.join(root,'messages.sqlite'),cacheRoot=path.join(root,'cache'),asset={data:Buffer.from('voice sample'),mime:'audio/ogg',name:'voice.ogg'};
 let downloads=0,online=true,s;
 const settings={kind:'native',phone:'12345',enabled:false,nativeReady:()=>online,nativeDownload:async()=>{downloads++;if(!online)throw Error('offline');return asset;}};
 const open=()=>createReception({file,cacheRoot,getSettings:()=>settings,getRules:()=>[]});
 try{
  s=open();
  s.enqueue([{id:'audio-1',from:'123456789',name:'Customer',text:'',timestamp:Date.now(),attachment:{provider:'native',raw:'{}',kind:'audio',mime:'audio/ogg',name:'voice.ogg'}}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);assert.equal(downloads,1);assert.deepEqual(await s.downloadAttachment('audio-1'),asset);assert.equal(downloads,1);
  s.close();online=false;s=open();assert.deepEqual(await s.downloadAttachment('audio-1'),asset);assert.equal(downloads,1);
 }finally{s?.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('native avatar cache uses account-provided endpoint and avoids repeat remote downloads',async()=>{
 const {createReception}=require('../src/whatsapp.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-avatar-'));let urls=0,fetches=0,s;
 try{
  s=createReception({file:':memory:',cacheRoot:root,getSettings:()=>({kind:'native',phone:'12345',enabled:false,nativeReady:()=>true,nativeAvatar:async phone=>{assert.equal(phone,'123456789');urls++;return 'https://pps.whatsapp.net/photo';}}),getRules:()=>[],fetchImpl:async url=>{assert.equal(url,'https://pps.whatsapp.net/photo');fetches++;return new Response(Buffer.from('photo'),{headers:{'Content-Type':'image/jpeg'}});}});
  s.enqueue([{id:'hello',from:'123456789',name:'Customer',text:'hi',timestamp:Date.now()}]);
  const [a,b]=await Promise.all([s.customerAvatar('123456789'),s.customerAvatar('123456789')]);assert.equal(a.data.toString(),'photo');assert.deepEqual(a,b);assert.deepEqual(await s.customerAvatar('123456789'),a);assert.equal(urls,1);assert.equal(fetches,1);
  await assert.rejects(s.customerAvatar('00000'),/客户不存在/);
 }finally{s?.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('linked device media is prefetched after reconnect and can be opened offline',async()=>{
 const {createReception}=require('../src/whatsapp.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-device-cache-'));
 const file=path.join(root,'chat.sqlite'),cacheRoot=path.join(root,'cache'),clock=1800000000000;
 const asset={data:Buffer.from('phone image'),mime:'image/png',name:'phone.png'};let online=false,downloads=0,s;
 const options={file,cacheRoot,now:()=>clock,getSettings:()=>({kind:'native',phone:'12345',enabled:false,nativeReady:()=>online,nativeDownload:async()=>{downloads++;if(!online)throw Error('offline');return asset;}}),getRules:()=>[]};
 try{s=createReception(options);s.enqueue([{id:'phone-image',from:'123456789',name:'Customer',text:'photo',timestamp:clock,outgoing:true,history:true,attachment:{provider:'native',raw:'{}',kind:'image',mime:'image/png',name:'phone.png'}}]);
 assert.equal(downloads,0);s.close();online=true;s=createReception(options);s.recover();
 for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
 assert.equal(downloads,1);const id=s.conversation('123456789').outgoing[0].id;assert.equal(createChatCache(cacheRoot).has('media',id),true);
 s.close();online=false;s=createReception(options);assert.deepEqual(await s.downloadAttachment(id),asset);assert.equal(downloads,1);
 }finally{s?.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('small cache writes avoid full directory scans and replacements update byte accounting',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cache-scan-')),original=fs.readdirSync;let scans=0;
 fs.readdirSync=function(...args){if(args[0]===root)scans++;return original.apply(this,args);};
 try{const cache=createChatCache(root,{limit:1024*1024}),asset={data:Buffer.alloc(30),mime:'image/png',name:'a'};
  for(let i=0;i<20;i++)assert.equal(cache.put('media',String(i),asset),true);
  assert.equal(scans,1);for(let i=0;i<20;i++)assert.equal(cache.put('media',String(i),asset),true);assert.equal(scans,1);
  assert.ok(cache.has('media','0'));assert.ok(cache.has('media','19'));
 }finally{fs.readdirSync=original;fs.rmSync(root,{recursive:true,force:true});}
});


test('avatar requests deduplicate verified phone aliases, avoid offline negative cache and recover on reconnect',async()=>{
 const {createReception}=require('../src/whatsapp.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-avatar-alias-'));let online=false,lookups=0,s;
 const phone='8801712345678',alias='lid:123456789012345',settings={kind:'native',phone:'12345',enabled:false,nativeReady:()=>online,nativeAvatar:async(customer,verified)=>{assert.equal(customer,alias);assert.equal(verified,phone);lookups++;return 'https://pps.whatsapp.net/photo';}};
 try{s=createReception({file:':memory:',cacheRoot:root,getSettings:()=>settings,getRules:()=>[],fetchImpl:async()=>Response.json({})});
 s.enqueue([{id:'phone',from:phone,name:'Customer',text:'hi',timestamp:Date.now(),history:true},{id:'lid',from:alias,phoneNumber:phone,name:'Customer',text:'hi',timestamp:Date.now(),history:true}]);
 await assert.rejects(s.customerAvatar(alias),/头像不可用/);assert.equal(lookups,0);
 online=true;await assert.rejects(s.customerAvatar(alias),/头像不可用/);assert.equal(lookups,1);await assert.rejects(s.customerAvatar(phone),/头像不可用/);assert.equal(lookups,1);
 }finally{s?.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('avatar queue handles more than twelve visible customers with bounded parallelism',async()=>{
 const {createReception}=require('../src/whatsapp.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-avatar-queue-'));let active=0,peak=0,count=0,s;
 try{s=createReception({file:':memory:',cacheRoot:root,getSettings:()=>({kind:'native',phone:'12345',enabled:false,nativeReady:()=>true,nativeAvatar:async()=>{active++;peak=Math.max(peak,active);await new Promise(r=>setImmediate(r));active--;count++;return 'https://pps.whatsapp.net/photo';}}),getRules:()=>[],fetchImpl:async()=>new Response(Buffer.from('photo'),{headers:{'Content-Type':'image/jpeg'}})});
 const phones=Array.from({length:20},(_,i)=>'880170000'+String(i).padStart(4,'0'));s.enqueue(phones.map((from,i)=>({id:'m'+i,from,name:'Customer',text:'hi',timestamp:Date.now(),history:true})));
 const photos=await Promise.all(phones.map(p=>s.customerAvatar(p)));assert.equal(photos.length,20);assert.equal(count,20);assert.ok(peak>1&&peak<=3);
 }finally{s?.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('oversized cache entries cannot evict useful media and atomic writes preserve bytes',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cache-oversize-'));
 try{
  const cache=createChatCache(root,{limit:180}),asset={data:Buffer.from('existing'),mime:'audio/ogg',name:'voice.ogg'};
  assert.equal(cache.put('media','keep',asset),true);
  assert.equal(cache.put('media','too-big',{...asset,data:Buffer.alloc(500)}),false);
  assert.equal(cache.put('media','keep',{...asset,data:Buffer.alloc(500)}),false);
  assert.deepEqual(cache.get('media','keep'),asset);
  assert.equal(cache.get('media','too-big'),null);
  assert.equal(fs.readdirSync(root).length,1);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('cache reconciliation removes only stale atomic-write temporary files',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cache-orphan-')),clock=Date.now();
 try{
  const old='a'.repeat(64)+'.cache.'+'b'.repeat(12)+'.tmp',recent='c'.repeat(64)+'.cache.'+'d'.repeat(12)+'.tmp',unrelated='keep.tmp';
  for(const name of [old,recent,unrelated])fs.writeFileSync(path.join(root,name),'data');
  fs.utimesSync(path.join(root,old),new Date(clock-7200000),new Date(clock-7200000));
  fs.utimesSync(path.join(root,unrelated),new Date(clock-7200000),new Date(clock-7200000));
  const cache=createChatCache(root,{now:()=>clock});assert.equal(cache.put('media','m',{data:Buffer.from('image'),mime:'image/png',name:'test'}),true);
  assert.equal(fs.existsSync(path.join(root,old)),false);
  assert.equal(fs.existsSync(path.join(root,recent)),true);
  assert.equal(fs.existsSync(path.join(root,unrelated)),true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
