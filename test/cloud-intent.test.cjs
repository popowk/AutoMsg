'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateIntent,publicIntent,redact,classify,testIntent,SAMPLES,vector,rank}=require('../src/cloud-intent.cjs');
const unit=index=>Array.from({length:1024},(_,i)=>i===index?1:0);
const refs=Object.values(SAMPLES).flatMap((samples,i)=>samples.map(()=>vector(unit(i))));
test('semantic rank abstains on close classes and returns only a supported intent',()=>{
 assert.equal(rank(vector(unit(0)),refs).intent,'purchase');
 assert.equal(rank(vector(unit(3)),refs).intent,'technical');
 assert.equal(rank(vector(unit(100)),refs),null);
 const tie=unit(0);tie[1]=1;assert.equal(rank(vector(tie),refs),null);
 assert.throws(()=>vector([1,2]),/格式/);
});
test('cloud intent is opt-in; keys stay private and obvious identifiers are removed',async()=>{
 assert.throws(()=>validateIntent({enabled:true}),/启用前/);
 assert.deepEqual(publicIntent(validateIntent({enabled:true,key:'secret'})),{enabled:true,hasKey:true,model:'BAAI/bge-m3'});
 assert.deepEqual(validateIntent({clear:true},{key:'secret'}),{enabled:false,key:''});
 assert.equal(redact('Email a@example.com or call +86 138 1234 5678 https://example.com'),'Email [email] or call [number] [url]');
 assert.equal(await classify({enabled:false,key:'secret'},'Hello',()=>{throw Error('unexpected request');}),null);
});
test('BGE-M3 batches reference samples, caches only public vectors and falls back on errors',async()=>{
 const lookup=new Map(Object.entries(SAMPLES).flatMap(([,samples],i)=>samples.map(t=>[t,i])));
 const calls=[];
 const fetchImpl=async(url,opts)=>{
  assert.equal(url,'https://api.siliconflow.cn/v1/embeddings');assert.equal(opts.redirect,'error');
  const body=JSON.parse(opts.body);assert.equal(body.model,'BAAI/bge-m3');assert.ok(body.input.length<=16);
  calls.push(body.input);
  return new Response(JSON.stringify({data:body.input.map((t,index)=>({index,embedding:unit(lookup.get(t)??0)})).reverse()}));
 };
 const config={enabled:true,key:'secret'};
 const result=await classify(config,'Want cameras a@example.com',fetchImpl);assert.equal(result.intent,'purchase');
 const warm=calls.length;assert.equal(calls.at(-1)[0],'Want cameras [email]');
 assert.equal((await classify(config,'Another order',fetchImpl)).intent,'purchase');assert.equal(calls.length,warm+1);
 assert.equal(await classify(config,'Please help',async()=>new Response('{}',{status:429})),null);
 assert.equal((await testIntent(config,fetchImpl)).ok,true);
});


test('intent provider rate limit opens cooldown, skips new requests and recovers via explicit test',async()=>{
 const {createCloudGuard}=require('../src/cloud-guard.cjs');let clock=1000,calls=0,fail=true;
 const events=[],guard=createCloudGuard({now:()=>clock,ledger:{record:(kind,delta)=>events.push({kind,...delta}),summary:()=>({})}}),config={enabled:true,key:'intent-key'};
 const lookup=new Map(Object.entries(SAMPLES).flatMap(([,samples],i)=>samples.map(t=>[t,i])));
 const fetchImpl=async(url,opts)=>{calls++;if(fail)return new Response('{}',{status:429,headers:{'retry-after':'90'}});const {input}=JSON.parse(opts.body);return Response.json({data:input.map((t,index)=>({index,embedding:unit(lookup.get(t)??0)}))});};
 assert.equal(await classify(config,'A new inquiry',fetchImpl,{cloudGuard:guard}),null);assert.equal(guard.status('intent',config).retryAt,91000);assert.equal(calls,1);
 assert.equal(await classify(config,'Another inquiry',fetchImpl,{cloudGuard:guard}),null);assert.equal(calls,1);assert.equal(guard.summary('intent',config).blocked,1);
 fail=false;assert.equal((await testIntent(config,fetchImpl,{cloudGuard:guard})).ok,true);assert.equal(guard.status('intent',config).state,'ready');
 assert.equal((await classify(config,'A new inquiry',fetchImpl,{cloudGuard:guard})).intent,'purchase');assert.ok(events.some(e=>e.kind==='intent'&&e.requests===1&&e.characters>0));
});


test('balanced Hindi and Urdu references and OEM classification remain distinct from purchase',()=>{
 assert.equal(new Set(Object.values(SAMPLES).map(a=>a.length)).size,1);
 assert.ok(Object.values(SAMPLES).every(a=>a.some(x=>/\p{Script=Devanagari}/u.test(x))&&a.some(x=>/[ٹڈڑںےھ]/u.test(x))));
 assert.equal(rank(vector(unit(5)),refs).intent,'oem');const mixed=unit(0);mixed[5]=1;assert.equal(rank(vector(mixed),refs),null);
});

test('long requests preserve their concluding intent and redact labeled identifiers',()=>{
 const message='Need cameras\nSerial number: AB123XYZ\nCloudSEE ID: ABCXYZ\nUsername: abc\nError Code: FFAA\nPassword: very-secret\n'+'details '.repeat(350)+'\nWe require OEM cooperation.';
 const clean=redact(message);
 assert.ok(Array.from(clean).length<=1800);
 assert.match(clean,/Need cameras/);assert.match(clean,/OEM cooperation\.$/);
 assert.doesNotMatch(clean,/AB123XYZ|ABCXYZ|very-secret|FFAA|Username: abc/);
 assert.throws(()=>validateIntent({enabled:true,key:'x',dailyRequests:0}),/预算/);
 assert.equal(publicIntent(validateIntent({enabled:true,key:'x',dailyRequests:25})).dailyRequests,25);
});
test('configured budget stops cold reference batch requests and returns to local fallback',async()=>{
 const {createCloudGuard}=require('../src/cloud-guard.cjs');
 let requests=0;const guard=createCloudGuard(),config={enabled:true,key:'budget-test',dailyRequests:1};
 const fetchImpl=async(url,opts)=>{requests++;const {input}=JSON.parse(opts.body);return Response.json({data:input.map((t,index)=>({index,embedding:unit(0)}))});};
 assert.equal(await classify(config,'I need to buy cameras',fetchImpl,{cloudGuard:guard}),null);
 assert.equal(requests,1);assert.equal(guard.summary('intent',config).budget.used,1);
 assert.equal(await classify(config,'I need more cameras',fetchImpl,{cloudGuard:guard}),null);assert.equal(requests,1);
});
