'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{createEvents}=require('../src/events.cjs');
test('overview changes reach other account subscribers without customer data',()=>{
 const events=createEvents(()=>true),create=(account,overview=true)=>{const res=new EventEmitter();res.messages=[];res.writeHead=()=>{};res.write=s=>{res.messages.push(s);return true;};res.end=()=>{};events.subscribe({},res,'session',account,overview);return res;};
 const a=create('a'),b=create('b'),all=create(''),isolated=create('c',false);
 try{events.emit('a');assert.equal(a.messages.at(-1),'event: change\ndata: {}\n\n');for(const r of [b,all])assert.equal(r.messages.at(-1),'event: overview\ndata: {}\n\n');assert.equal(isolated.messages.length,1);}finally{events.close();}
});
