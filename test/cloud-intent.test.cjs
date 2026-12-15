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
