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
