'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCloudGuard}=require('../src/cloud-guard.cjs');
const err=(status,extra={})=>Object.assign(Error('provider rejected'),{status,...extra});
test('authentication and quota cooldown isolates providers and credentials; explicit probe restores access',async()=>{
 let clock=1000,calls=0;const g=createCloudGuard({now:()=>clock}),cfg={key:'secret',region:'eastasia'},other={...cfg,key:'new'};
 const fail=async()=>{calls++;throw err(401);};
 await assert.rejects(g.run('translation',cfg,fail),/rejected/);
 assert.deepEqual(g.status('translation',cfg),{state:'cooldown',retryAt:301000,reason:'credentials'});
 await assert.rejects(g.run('translation',cfg,fail),/暂时暂停/);assert.equal(calls,1);
 assert.equal(await g.run('speech',cfg,async()=>1),1);
 assert.equal(await g.run('translation',other,async()=>2),2);
 assert.equal(await g.run('translation',cfg,async()=>3,{probe:true}),3);
 assert.deepEqual(g.status('translation',cfg),{state:'ready'});
 await assert.rejects(g.run('translation',cfg,async()=>{throw err(402);}));
 assert.equal(g.status('translation',cfg).reason,'quota');
});
test('rate limit honors retry-after and permits only one recovery request after cooldown',async()=>{
 let clock=1000;const g=createCloudGuard({now:()=>clock}),cfg={key:'secret'};
 await assert.rejects(g.run('speech',cfg,async()=>{throw err(429,{retryAfterMs:90000});}));
 assert.equal(g.status('speech',cfg).retryAt,91000);
 clock=91000;let finish;const probe=g.run('speech',cfg,()=>new Promise(resolve=>{finish=resolve;}));
 await assert.rejects(g.run('speech',cfg,async()=>{throw Error('unexpected');}),/暂时暂停/);
 finish('ok');assert.equal(await probe,'ok');
 assert.equal(await g.run('speech',cfg,async()=>true),true);
});
test('three transient errors open a cooldown while invalid media does not; old success cannot clear cooldown',async()=>{
 const g=createCloudGuard({now:()=>1000}),cfg={key:'secret'};
 for(let i=0;i<4;i++)await assert.rejects(g.run('speech',cfg,async()=>{throw Error('unsupported file');}));
 assert.equal(g.status('speech',cfg).state,'ready');
 let finish;const prior=g.run('speech',cfg,()=>new Promise(resolve=>{finish=resolve;}));
 for(let i=0;i<3;i++)await assert.rejects(g.run('speech',cfg,async()=>{throw err(503);}));
 assert.equal(g.status('speech',cfg).reason,'unavailable');
 finish('old success');await prior;assert.equal(g.status('speech',cfg).state,'cooldown');
});

test('daily task summary resets on Beijing midnight and does not claim provider quota or leak keys',async()=>{
 let clock=Date.UTC(2026,11,15,15,59,59);const g=createCloudGuard({now:()=>clock}),cfg={enabled:true,key:'secret'};
 assert.equal(g.summary('translation',cfg).state,'unverified');
 await g.run('translation',cfg,async()=>true);assert.equal(g.summary('translation',cfg).state,'available');
 await assert.rejects(g.run('translation',cfg,async()=>{throw err(429);}));
 await assert.rejects(g.run('translation',cfg,async()=>true));
 const value=g.summary('translation',cfg);assert.equal(value.day,'2026-12-15');assert.equal(value.started,2);assert.equal(value.succeeded,1);assert.equal(value.failed,1);assert.equal(value.blocked,1);assert.equal(value.state,'cooldown');
 assert.ok(!JSON.stringify(value).includes('secret'));
 clock+=1000;assert.equal(g.summary('translation',cfg).day,'2026-12-16');assert.equal(g.summary('translation',cfg).started,0);
 assert.equal(g.summary('speech',{}).state,'disabled');
});

test('request budget accounts for persisted usage, reserves atomically, and resets at Beijing midnight',()=>{
 let clock=Date.UTC(2026,11,15,15,59,59),day='2026-12-15',requests=2;
 const g=createCloudGuard({now:()=>clock,ledger:{record(kind,delta){requests+=delta.requests||0;},summary(){return {today:{requests}};}}}),cfg={enabled:true,dailyRequests:3};
 g.reserveRequests('intent',cfg,{requests:1,characters:10});assert.equal(requests,3);
 assert.throws(()=>g.reserveRequests('intent',cfg,{requests:1}),/预算/);assert.equal(requests,3);
 clock+=1000;requests=0;g.reserveRequests('intent',cfg,{requests:1});assert.equal(g.summary('intent',cfg).budget.used,1);
});

test('speech budget reserves before dispatch and does not treat quota rejection as provider failure',async()=>{
 const g=createCloudGuard(),s={enabled:true,dailyRequests:2};
 g.reserveRequests('speech',s,{requests:1});g.reserveRequests('speech',s,{requests:1});g.reserveRequests('speech',s,{audioMs:1234});
 await assert.rejects(g.run('speech',s,async()=>g.reserveRequests('speech',s,{requests:1})),/预算/);
 const health=g.summary('speech',s);assert.equal(health.budget.used,2);assert.equal(health.state,'budget_exhausted');assert.equal(health.failed,0);
});
