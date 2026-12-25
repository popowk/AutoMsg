'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{createEvents}=require('../src/events.cjs');
test('overview changes reach other account subscribers without customer data',()=>{
 const events=createEvents(()=>true),create=(account,overview=true)=>{const res=new EventEmitter();res.messages=[];res.writeHead=()=>{};res.write=s=>{res.messages.push(s);return true;};res.end=()=>{};events.subscribe({},res,'session',account,overview);return res;};
 const a=create('a'),b=create('b'),all=create(''),isolated=create('c',false);
 try{events.emit('a');assert.equal(a.messages.at(-1),'event: change\ndata: {}\n\n');for(const r of [b,all])assert.equal(r.messages.at(-1),'event: overview\ndata: {}\n\n');assert.equal(isolated.messages.length,1);}finally{events.close();}
});

test('SSE isolates accounts and revokes sessions',()=>{
 let valid=true;const bus=createEvents(()=>valid);
 const response=()=>Object.assign(new EventEmitter(),{messages:[],writeHead(){},write(s){this.messages.push(s);return true;},end(){this.ended=true;this.emit('close');}});
 const a=response(),b=response();bus.subscribe({},a,'a','111');bus.subscribe({},b,'b','222');bus.emit('111');assert.equal(a.messages.length,2);assert.equal(b.messages.length,1);valid=false;bus.revoke();assert.equal(a.ended,true);assert.equal(b.ended,true);bus.close();
});
