'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createCloudUsage}=require('../src/cloud-usage.cjs');
const {createCloudGuard}=require('../src/cloud-guard.cjs');
const {translate}=require('../src/translation.cjs');
const {transcribe}=require('../src/speech.cjs');
test('cloud usage survives restart, separates Beijing day/month, and stores only numeric aggregates',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-usage-')),file=path.join(dir,'usage.json');
 let now=Date.UTC(2026,11,31,15,59,59);
 try{
  const ledger=createCloudUsage(file,{now:()=>now}),guard=createCloudGuard({now:()=>now,ledger});
  const cfg={enabled:true,key:'private-token'};
  let attempts=0;
  await translate(cfg,'A😀中',async()=>{attempts++;return attempts===1?Response.json({}, {status:503}):Response.json([{translations:[{to:'zh-Hans',text:'译文'}]}]);},{cloudGuard:guard});
  const today=ledger.summary('translation').today;
  assert.equal(today.requests,2);assert.equal(today.characters,6);assert.equal(today.started,1);assert.equal(today.succeeded,1);
  assert.ok(!fs.readFileSync(file,'utf8').includes('private-token'));assert.ok(!fs.readFileSync(file,'utf8').includes('A😀中'));
  assert.deepEqual(createCloudUsage(file,{now:()=>now}).summary('translation').today,today);
  now+=1000;const next=createCloudUsage(file,{now:()=>now});assert.equal(next.summary('translation').month,'2027-01');assert.equal(next.summary('translation').monthly.characters,0);
  next.record('speech',{audioMs:12500,requests:1});assert.equal(createCloudUsage(file,{now:()=>now}).summary('speech').today.audioMs,12500);
  next.record('intent',{requests:2,characters:60});assert.equal(createCloudUsage(file,{now:()=>now}).summary('intent').today.characters,60);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('speech records actual returned duration and flags missing duration without inventing seconds',async()=>{
 const config={enabled:true,key:'secret',url:'https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/ai/run/@cf/openai/whisper-large-v3-turbo',model:'@cf/openai/whisper-large-v3-turbo'},audio={data:Buffer.from('audio'),mime:'audio/ogg'},events=[];
 const recordUsage=v=>events.push(v);
 await transcribe(config,audio,async()=>Response.json({success:true,result:{text:'Hello',transcription_info:{duration:12.5}}}),{recordUsage});
 await transcribe(config,audio,async()=>Response.json({success:true,result:{text:'Hello'}}),{recordUsage});
 assert.deepEqual(events,[{requests:1},{audioMs:12500},{requests:1},{unknownDuration:1}]);
});
test('usage storage failure does not stop cloud operations',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-usage-'));
 try{
  const file=path.join(dir,'blocked');fs.mkdirSync(file);
  const ledger=createCloudUsage(file),guard=createCloudGuard({ledger});
  assert.equal(await guard.run('speech',{enabled:true},async()=>42),42);
  assert.equal(ledger.summary('speech').today.succeeded,1);assert.equal(ledger.summary('speech').storageHealthy,false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('empty or invalid usage deltas do not create or rewrite the persisted ledger',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-usage-noop-')),file=path.join(dir,'usage.json');
 try{
  const ledger=createCloudUsage(file);ledger.record('intent',{requests:0,characters:-1});assert.equal(fs.existsSync(file),false);
  ledger.record('intent',{requests:1});const before=fs.readFileSync(file,'utf8');
  ledger.record('intent',{requests:0});assert.equal(fs.readFileSync(file,'utf8'),before);
  assert.equal(createCloudUsage(file).summary('intent').today.requests,1);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('translation monthly character budget counts retry attempts and resets at Beijing month boundary',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-budget-month-')),file=path.join(dir,'usage.json');
 let now=Date.UTC(2026,11,31,15,59,59),calls=0;
 const config={enabled:true,key:'test',monthlyCharacters:6};
 const fetchImpl=async()=>{calls++;return Response.json([{translations:[{to:'zh-Hans',text:'译文'}]}]);};
 try{
  const ledger=createCloudUsage(file,{now:()=>now}),guard=createCloudGuard({ledger,now:()=>now});
  await translate(config,'ABC',fetchImpl,{cloudGuard:guard});
  await translate(config,'XYZ',fetchImpl,{cloudGuard:guard});
  await assert.rejects(translate(config,'A',fetchImpl,{cloudGuard:guard}),/预算/);assert.equal(calls,2);
  const restarted=createCloudGuard({ledger:createCloudUsage(file,{now:()=>now}),now:()=>now});
  await assert.rejects(translate(config,'A',fetchImpl,{cloudGuard:restarted}),/预算/);assert.equal(calls,2);
  now+=1000;await translate(config,'A',fetchImpl,{cloudGuard:restarted});assert.equal(calls,3);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('unreadable ledger does not silently reset usage or permit provider calls',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-budget-corrupt-')),file=path.join(dir,'usage.json');
 try{
  fs.writeFileSync(file,'broken');const ledger=createCloudUsage(file),guard=createCloudGuard({ledger});
  let calls=0;await assert.rejects(translate({enabled:true,key:'test'},'hello',async()=>{calls++;},{cloudGuard:guard}),/用量/);
  assert.equal(calls,0);assert.equal(fs.readFileSync(file,'utf8'),'broken');
  assert.equal(guard.summary('translation',{enabled:true}).state,'budget_unavailable');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});


test('malformed counters in valid JSON fail closed and preserve the original budget file',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-usage-values-')),file=path.join(dir,'usage.json');
 const now=()=>Date.UTC(2026,11,15,4),day='2026-12-15';
 try{
  for(const [date,row] of [[day,{translation:{characters:-1}}],[day,{translation:{characters:'1800000'}}],[day,{speech:{requests:null}}],[day,{intent:{requests:1.5}}],[day,{translation:[]}],[day,{translation:null}],['2026-02-30',{speech:{requests:12}}],[day,[]]]){
   const original=JSON.stringify({version:1,days:{[date]:row}});
   fs.writeFileSync(file,original);
   const ledger=createCloudUsage(file,{now}),guard=createCloudGuard({ledger,now});
   assert.equal(ledger.summary('translation').storageHealthy,false);
   let calls=0;await assert.rejects(translate({enabled:true,key:'test'},'hello',async()=>{calls++;},{cloudGuard:guard}),/用量/);
   assert.equal(calls,0);assert.equal(fs.readFileSync(file,'utf8'),original);
   for(const kind of ['speech','intent'])assert.throws(()=>guard.reserveRequests(kind,{enabled:true},{requests:1}),/用量/);
  }
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('sparse legacy usage counters remain valid and monthly aggregates saturate safely',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-usage-sparse-')),file=path.join(dir,'usage.json');
 try{
  fs.writeFileSync(file,JSON.stringify({version:1,days:{'2026-12-14':{translation:{characters:Number.MAX_SAFE_INTEGER}},'2026-12-15':{translation:{characters:7},speech:{requests:2}}}}));
  const ledger=createCloudUsage(file,{now:()=>Date.UTC(2026,11,15,4)});
  assert.equal(ledger.summary('translation').storageHealthy,true);assert.equal(ledger.summary('translation').monthly.characters,Number.MAX_SAFE_INTEGER);
  assert.equal(ledger.summary('speech').today.requests,2);assert.equal(ledger.summary('speech').today.audioMs,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
