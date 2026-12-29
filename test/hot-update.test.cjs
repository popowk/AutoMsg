'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verify,digest,createHot}=require('../src/hot-update.cjs');
const trust={abi:'abi',target:'lite'};
function pack(version='0.1.2',names=['server.cjs','index.html','ui.js','ui.css']){
 return Buffer.from(JSON.stringify({format:2,abi:'abi',target:'lite',version,channel:'preview',files:names.map(name=>({name,data:Buffer.from('test').toString('base64')}))}));
}
test('checksum, traversal, incompatible ABI and missing files',()=>{
 const bytes=pack();
 assert.equal(verify(bytes,trust,digest(bytes)).version,'0.1.2');
 assert.throws(()=>verify(bytes,{abi:'wrong',target:'lite'},digest(bytes)),/Incompatible/);
 const invalid=pack('0.1.2', ['../evil.js']);assert.throws(()=>verify(invalid,trust,digest(invalid)),/Invalid file/);
 assert.throws(()=>verify(bytes,trust,'sha256:'+'0'.repeat(64)),/checksum/);
 assert.throws(()=>verify(bytes,trust),/checksum/);
});
test('stage, rollback failed trial, activate new version and reject corrupted cache',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-'));
 let v='0.1.2',bad=false;
 const fetchImpl=async url=>{const bytes=pack(v);return url.includes('api.github.com')?new Response(JSON.stringify([{tag_name:'v'+v+'-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-Lite-'+v+'-hot.json',state:'uploaded',size:bytes.length,digest:bad?'sha256:'+'0'.repeat(64):digest(bytes)}]}])):new Response(bytes);};
 const create=()=>createHot({root,trust,installed:'0.1.1',fetchImpl});
 try{let h=create();bad=true;await assert.rejects(h.check('0.1.1','preview'),/checksum/);bad=false;
 assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().trial,true);
 h=create();assert.equal(h.boot().version,'0.1.1');assert.equal((await h.check('0.1.1','preview')).state,'rollback');
 v='0.1.3';assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().version,v);h.healthy();assert.equal(create().boot().version,v);
 fs.writeFileSync(path.join(root,v+'.bundle'),'corrupt');assert.equal(create().boot().version,'0.1.1');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('configured HTTPS mirror is preferred and retains GitHub digest validation',async()=>{
 const {proxyURL}=require('../src/proxy.cjs');
 assert.equal(proxyURL('https://mirror.example/proxy'),'https://mirror.example/proxy/');
 for(const url of ['http://mirror.example','https://127.0.0.1','https://user:pass@mirror.example','https://mirror.example/?x=1'])assert.throws(()=>proxyURL(url));
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-mirror-'));const bytes=pack('0.1.2');let calls=[];
 const fetchImpl=async url=>{calls.push(url);if(url.includes('api.github.com'))return new Response(JSON.stringify([{tag_name:'v0.1.2-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}]));if(url.startsWith('https://github.com/'))throw Error('direct should not be needed');return new Response(bytes);};
 try{const h=createHot({root,trust,installed:'0.1.1',fetchImpl});assert.equal((await h.check('0.1.1','preview','https://mirror.example/')).state,'staged');assert.equal(calls.length,2);assert.match(calls[1],/^https:\/\/mirror\.example\/https:\/\/github\.com\/popowk\/AutoMsg/);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('activated runtime startup rejection restores packaged runtime without redownloading failed version',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-active-'));let v='0.1.2';
 const fetchImpl=async url=>{const bytes=pack(v);return url.includes('api.github.com')?new Response(JSON.stringify([{tag_name:'v'+v+'-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-'+v+'-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}])):new Response(bytes);};
 const create=()=>createHot({root,trust,installed:'0.1.1',fetchImpl});
 try{
  let h=create();assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().trial,true);h.healthy();
  h=create();assert.deepEqual(h.boot(),{version:v,dir:path.join(root,'runtime-'+v),trial:false});
  assert.equal(h.rejectBoot('0.9.9'),false);assert.equal(h.rejectBoot(v),true);assert.equal(h.rejectBoot(v),false);
  assert.equal(fs.existsSync(path.join(root,v+'.bundle')),false);
  h=create();assert.deepEqual(h.boot(),{version:'0.1.1',dir:null,trial:false});assert.equal((await h.check('0.1.1','preview')).state,'rollback');
  v='0.1.3';assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().version,v);h.healthy();
  v='0.1.4';assert.equal((await h.check('0.1.3','preview')).state,'staged');assert.equal(h.boot().trial,true);
  assert.equal(h.rejectBoot(v),true);h=create();assert.equal(h.boot().version,'0.1.3');assert.equal(h.rejectBoot('0.1.3'),true);
  h=create();assert.equal(h.boot().version,'0.1.1');assert.equal((await h.check('0.1.1','preview')).state,'rollback');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('Lite accepts only its own release artifact and target even with matching ABI',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-hot-'));
 const lite=pack('0.1.2'),foreign=Buffer.from(JSON.stringify({...JSON.parse(lite),target:'foreign'}));
 const liteTrust={abi:'abi',target:'lite'};
 assert.throws(()=>verify(foreign,liteTrust,digest(foreign)),/Incompatible/);
 assert.throws(()=>verify(lite,{abi:'abi',target:'foreign'},digest(lite)),/Incompatible/);assert.throws(()=>createHot({root,trust:{abi:'abi',target:'foreign'},installed:'0.1.1'}),/Invalid update target/);
 assert.equal(verify(lite,liteTrust,digest(lite)).target,'lite');
 const records=[['AutoMsg-0.1.2-hot.json',foreign],['AutoMsg-Lite-0.1.2-hot.json',lite]].map(([name,data])=>({name,state:'uploaded',size:data.length,digest:digest(data)}));
 let urls=[],offerLite=false;
 const fetchImpl=async url=>{urls.push(url);if(url.includes('api.github.com'))return new Response(JSON.stringify([{tag_name:'v0.1.2-preview',prerelease:true,assets:offerLite?records:records.slice(0,1)}]));return new Response(url.includes('AutoMsg-Lite-')?lite:foreign);};
 try{
  const h=createHot({root,trust:liteTrust,installed:'0.1.1',fetchImpl});
  assert.equal((await h.check('0.1.1','preview')).state,'full_required');
  assert.equal(urls.length,1);offerLite=true;
  assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.match(urls.at(-1),/AutoMsg-Lite-0\.1\.2-hot\.json$/);
  assert.equal(h.boot().trial,true);h.healthy();
  assert.equal(createHot({root,trust:liteTrust,installed:'0.1.1',fetchImpl}).boot().version,'0.1.2');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('hot update cancels rejected response bodies and bounds release metadata',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-bounds-'));
 const bytes=pack();let mode='metadata-http',cancelled=0;
 function rejected(status,headers={}){
  return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(1));},cancel(){cancelled++;}}),{status,headers});
 }
 const fetchImpl=async url=>{
  if(url.includes('api.github.com')){
   if(mode==='metadata-http')return rejected(503);
   if(mode==='metadata-size')return rejected(200,{'content-length':String(3*1024*1024)});
   if(mode==='metadata-stream')return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(2*1024*1024+1));},cancel(){cancelled++;}}));
   return new Response(JSON.stringify([{tag_name:'v0.1.2-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}]));
  }
  if(mode==='download-http')return rejected(502);
  if(mode==='download-size')return rejected(200,{'content-length':String(5*1024*1024)});
  return new Response(bytes);
 };
 try{
  const hot=createHot({root,trust,installed:'0.1.1',fetchImpl});
  for(const [value,error] of [['metadata-http',/Release HTTP 503/],['metadata-size',/Release too large/],['metadata-stream',/Release too large/],['download-http',/Download HTTP 502/],['download-size',/Download too large/]]){
   mode=value;await assert.rejects(hot.check('0.1.1','preview'),error);
  }
  assert.equal(cancelled,5);assert.equal(hot.boot().version,'0.1.1');
  mode='valid';assert.equal((await hot.check('0.1.1','preview')).state,'staged');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('unapproved pending update advances to newer release and keeps verified offline fallback',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-refresh-'));
 let v='0.1.2',offline=false,bad=false,downloads=0;
 const fetchImpl=async url=>{
  const bytes=pack(v);
  if(url.includes('api.github.com')){
   if(offline)throw Error('offline');
   return Response.json([{tag_name:'v'+v+'-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-Lite-'+v+'-hot.json',state:'uploaded',size:bytes.length,digest:bad?'sha256:'+'0'.repeat(64):digest(bytes)}]}]);
  }
  downloads++;return new Response(bytes);
 };
 try{
  const h=createHot({root,trust,installed:'0.1.1',fetchImpl,manual:true});
  assert.equal((await h.check('0.1.1','preview')).version,'0.1.2');assert.equal(downloads,1);
  assert.equal((await h.check('0.1.1','preview')).version,'0.1.2');assert.equal(downloads,1);
  offline=true;assert.equal((await h.check('0.1.1','preview')).version,'0.1.2');offline=false;
  v='0.1.3';bad=true;const failed=await h.check('0.1.1','preview');assert.equal(failed.version,'0.1.3');assert.equal(failed.state,'newer_failed');assert.equal(failed.cachedVersion,'0.1.2');assert.equal(h.approvePending('0.1.2','preview'),false);
  assert.equal(fs.existsSync(path.join(root,'0.1.2.bundle')),true);
  bad=false;assert.equal((await h.check('0.1.1','preview')).version,'0.1.3');
  assert.equal(fs.existsSync(path.join(root,'0.1.2.bundle')),false);
  assert.equal(h.approvePending('0.1.3','preview'),true);
  v='0.1.4';assert.equal((await h.check('0.1.1','preview')).version,'0.1.3');
  assert.equal(h.boot().version,'0.1.3');h.healthy();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('manual installer lookup and hot download share one metadata request and retry after settlement',async()=>{
 const {createReleaseReader,checkRelease}=require('../src/releases.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-release-share-'));
 const bytes=pack();let metadata=0,downloads=0,release,offline=false;
 const fetchImpl=async url=>{
  if(!url.includes('api.github.com')){downloads++;return new Response(bytes);}
  metadata++;if(offline)throw Error('offline');
  return new Promise(resolve=>{release=()=>resolve(Response.json([{tag_name:'v0.1.2-preview',prerelease:true,assets:[
   {name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)},
   {name:'AutoMsg-Lite-0.1.2-linux-arm64.tar.gz',state:'uploaded',size:123}
  ]}]))});
 };
 const readRows=createReleaseReader(fetchImpl);
 const h=createHot({root,trust,installed:'0.1.1',fetchImpl,readRows,manual:true});
 try{
  const manual=checkRelease('0.1.1','preview','linux',fetchImpl,'arm64','lite',readRows);
  const update=h.check('0.1.1','preview');await Promise.resolve();
  assert.equal(metadata,1);release();
  assert.equal((await manual).state,'available');assert.equal((await update).state,'staged');assert.equal(downloads,1);
  offline=true;assert.equal((await checkRelease('0.1.1','preview','linux',fetchImpl,'arm64','lite',readRows)).state,'error');assert.equal(metadata,2);
  offline=false;const retry=checkRelease('0.1.1','preview','linux',fetchImpl,'arm64','lite',readRows);await Promise.resolve();assert.equal(metadata,3);release();assert.equal((await retry).state,'available');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('bad configured mirror falls back to GitHub and validates the official checksum',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-mirror-fallback-')),bytes=pack(),urls=[];
 const readRows=async()=>[{tag_name:'v0.1.2-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}];
 try{
  const h=createHot({root,trust,installed:'0.1.1',readRows,fetchImpl:async url=>{urls.push(url);return new Response(url.startsWith('https://mirror.example/')?Buffer.alloc(bytes.length,65):bytes);}});
  assert.equal((await h.check('0.1.1','preview','https://mirror.example/')).state,'staged');
  assert.equal(urls.length,2);assert.match(urls[0],/^https:\/\/mirror\.example\//);assert.match(urls[1],/^https:\/\/github\.com\//);
  assert.equal((await h.check('0.1.1','preview','https://mirror.example/')).state,'staged');assert.equal(urls.length,2);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('verified incompatible package requires a full update without redundant mirror download',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-incompatible-')),bytes=Buffer.from(JSON.stringify({...JSON.parse(pack()),abi:'new-abi'}));let downloads=0;
 try{
  const h=createHot({root,trust,installed:'0.1.1',readRows:async()=>[{tag_name:'v0.1.2-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}],fetchImpl:async()=>{downloads++;return new Response(bytes);}});
  assert.deepEqual(await h.check('0.1.1','preview','https://mirror.example/'),{state:'full_required',version:'0.1.2'});assert.equal(downloads,1);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('healthy startup prunes orphan hot cache files but preserves pending packages and unrelated files',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-orphans-')),bytes=pack();
 const fetchImpl=async url=>url.includes('api.github.com')?Response.json([{tag_name:'v0.1.2-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}]):new Response(bytes);
 try{
  const h=createHot({root,trust,installed:'0.1.1',fetchImpl,manual:true});
  await h.check('0.1.1','preview');
  for(const name of ['0.0.9.bundle','0.0.8.bundle.tmp','keep.txt'])fs.writeFileSync(path.join(root,name),'test');
  fs.mkdirSync(path.join(root,'runtime-0.0.9'));
  h.healthy();
  for(const name of ['0.0.9.bundle','0.0.8.bundle.tmp','runtime-0.0.9'])assert.equal(fs.existsSync(path.join(root,name)),false);
  assert.equal(fs.existsSync(path.join(root,'0.1.2.bundle')),true);assert.equal(fs.existsSync(path.join(root,'keep.txt')),true);
  assert.equal(h.approvePending('0.1.2','preview'),true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('identical concurrent update checks share one verified download',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-singleflight-')),bytes=pack();let metadata=0,downloads=0;
 const readRows=async()=>{metadata++;return [{tag_name:'v0.1.2-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-Lite-0.1.2-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}];};
 const h=createHot({root,trust,installed:'0.1.1',readRows,fetchImpl:async()=>{downloads++;return new Response(bytes);},manual:true});
 try{const a=h.check('0.1.1','preview'),b=h.check('0.1.1','preview');assert.equal(a,b);assert.equal((await a).state,'staged');assert.equal(metadata,1);assert.equal(downloads,1);assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(downloads,1);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('a newer incompatible base blocks the older cached hot update instead of installing obsolete code',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-new-base-'));let v='0.1.2',offline=false;
 const bytes=()=>v==='0.1.2'?pack(v):Buffer.from(JSON.stringify({...JSON.parse(pack(v)),abi:'different-base'}));
 const options={root,trust,installed:'0.1.1',manual:true,readRows:async()=>{if(offline)throw Error('offline');return [{tag_name:'v'+v+'-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-'+v+'-hot.json',state:'uploaded',size:bytes().length,digest:digest(bytes())}]}];},fetchImpl:async()=>new Response(bytes())};
 try{let h=createHot(options);assert.equal((await h.check('0.1.1','preview')).version,'0.1.2');v='0.1.3';
 const r=await h.check('0.1.1','preview');assert.deepEqual(r,{state:'full_required',version:'0.1.3',cachedVersion:'0.1.2'});assert.equal(h.approvePending('0.1.2','preview'),false);
 h=createHot(options);offline=true;assert.deepEqual(await h.check('0.1.1','preview'),r);assert.equal(h.approvePending('0.1.2','preview'),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('release channels select complete compatible assets',()=>{
 const {selectRelease}=require('../src/releases.cjs');
 const make=(v,preview)=>({tag_name:'v'+v+(preview?'-preview':''),prerelease:preview,draft:false,assets:[{name:'AutoMsg-Lite-'+v+'-linux-arm64.tar.gz',state:'uploaded',size:1}]});
 const rows=[make('0.1.20',true),make('0.1.15',false),make('0.1.9',true)];
 assert.equal(selectRelease(rows,'0.1.13','stable','linux','arm64').version,'0.1.15');assert.equal(selectRelease(rows,'0.1.13','preview','linux','arm64').version,'0.1.20');assert.equal(selectRelease(rows,'0.1.20','preview','linux','arm64').state,'current');
 assert.equal(selectRelease(rows,'0.1.13','stable','linux','x64').state,'unsupported');
 assert.equal(selectRelease(rows,'0.1.13','stable','linux','arm64','other').state,'unsupported');
 assert.equal(selectRelease([], '0.1.13','stable','linux','arm64').state,'no_release');
});

test('rejected stable release remains quarantined until a verified manual retry and approval',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-retry-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const installed='0.1.766',v='0.2.16',file=path.join(root,'state.json');
 fs.writeFileSync(file,JSON.stringify({rejected:v}));
 let attempts=0,corrupt=true;
 const bytes=Buffer.from(JSON.stringify({...JSON.parse(pack(v)),channel:'stable'}));
 const create=()=>createHot({root,trust,installed,manual:true,readRows:async()=>[
  {tag_name:'v'+v,prerelease:false,assets:[{name:'AutoMsg-Lite-'+v+'-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}
 ],fetchImpl:async()=>{attempts++;return new Response(corrupt?Buffer.alloc(bytes.length):bytes);}});
 let h=create();
 assert.deepEqual(await h.check(installed,'stable'),{state:'rollback',version:v});
 await assert.rejects(h.check(installed,'stable','','0.2.15'));
 assert.equal(attempts,0);
 await assert.rejects(h.check(installed,'stable','',v),/checksum/);
 assert.equal((await h.check(installed,'stable')).state,'rollback');
 corrupt=false;
 assert.equal((await h.check(installed,'stable','',v)).manualOnly,true);
 h=create();assert.equal(h.boot().version,installed);
 assert.equal((await h.check(installed,'stable')).manualOnly,true);assert.equal(attempts,2);
 assert.ok(h.approvePending(v,'stable'));h=create();assert.equal(h.boot().version,v);
 h.healthy();assert.equal(JSON.parse(fs.readFileSync(file)).rejected,null);
});
test('a full upgrade retains historical failures without blocking later versions',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-legacy-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'state.json'),JSON.stringify({rejected:'0.2.16'}));
 const h=createHot({root,trust,installed:'0.2.17'});
 assert.equal(h.boot().version,'0.2.17');
 assert.deepEqual(h.failures().map(f=>f.version),['0.2.16']);
 assert.equal(JSON.parse(fs.readFileSync(path.join(root,'state.json'))).rejected,null);
});
