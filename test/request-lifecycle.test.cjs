'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createRequestTracker}=require('../src/server.cjs');
function response(){const res=new EventEmitter();res.destroyed=false;res.writableFinished=false;return res;}
test('disconnected request remains active until asynchronous handler settles',()=>{
 let now=10000;const tracker=createRequestTracker(()=>now),res=response(),done=tracker.begin(res);
 assert.equal(tracker.active(),1);res.destroyed=true;res.emit('close');assert.equal(tracker.active(),1);assert.equal(tracker.idle(true),false);
 now+=2000;done();assert.equal(tracker.active(),0);assert.equal(tracker.idle(true),true);assert.equal(tracker.idle(),false);
 now+=1500;assert.equal(tracker.idle(),true);done();res.emit('finish');assert.equal(tracker.active(),0);
});
test('settled handler remains active until response flushes; overlapping requests stay independent',()=>{
 const tracker=createRequestTracker(()=>10000),a=response(),b=response(),doneA=tracker.begin(a),doneB=tracker.begin(b);
 doneA();assert.equal(tracker.active(),2);a.writableFinished=true;a.emit('finish');assert.equal(tracker.active(),1);a.emit('close');
 b.destroyed=true;b.emit('close');assert.equal(tracker.active(),1);doneB();assert.equal(tracker.active(),0);assert.equal(tracker.idle(true),true);
 assert.equal(a.listenerCount('close'),0);assert.equal(b.listenerCount('finish'),0);
});
test('response already destroyed at tracking start still waits for handler',()=>{
 const tracker=createRequestTracker(),res=response();res.destroyed=true;const done=tracker.begin(res);
 assert.equal(tracker.active(),1);done();assert.equal(tracker.active(),0);
});
