'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMonitor}=require('../src/gateway-monitor.cjs');
test('deleted gateway state does not prevent monitoring an account recreated with the same ID',async()=>{
 let rows=[{phone:'12345',kind:'gateway',gateway:{port:3000,session:'default',key:'test',autoReconnect:false}}],requests=0;
 const monitor=createMonitor({list:()=>rows,fetchImpl:async()=>{requests++;return Response.json({status:'WORKING'});}});
 try{
  await monitor.tick();assert.equal(requests,1);
  monitor.reset('12345');rows=[];assert.equal(monitor.forget('12345'),true);
  assert.equal(monitor.get('12345').state,'unknown');
  rows=[{phone:'12345',kind:'gateway',gateway:{port:3000,session:'default',key:'test',autoReconnect:false}}];
  await monitor.tick();assert.equal(requests,2);
 }finally{monitor.close();}
});
test('monitor refuses to discard generation guards while a status request is active',async()=>{
 let finish;const rows=[{phone:'12345',kind:'gateway',gateway:{port:3000,session:'default',key:'test',autoReconnect:false}}];
 const monitor=createMonitor({list:()=>rows,fetchImpl:()=>new Promise(r=>{finish=r;})});
 try{
  const tick=monitor.tick();assert.equal(monitor.idle('12345'),false);
  monitor.reset('12345');assert.equal(monitor.forget('12345'),false);
  finish(Response.json({status:'WORKING'}));await tick;
  assert.equal(monitor.get('12345').state,'unknown');assert.equal(monitor.forget('12345'),true);
 }finally{monitor.close();}
});
