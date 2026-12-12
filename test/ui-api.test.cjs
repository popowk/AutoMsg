'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const code=source.slice(source.indexOf('async function api('),source.indexOf('// Global settings'));
function setup(fetch){
 const signals=[];
 const api=new Function('fetch','AbortSignal','URLSearchParams','signals',`let account='A';${code};return api;`)(fetch,{timeout:ms=>{const signal={aborted:false,ms};signals.push(signal);return signal;}},URLSearchParams,signals);
 return {api,signals};
}
test('API calls use bounded read and write deadlines and preserve account scope',async()=>{
 const calls=[],h=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({ok:true})};});
 await h.api('overview-view');await h.api('speech-retry',{id:'1'}, {}, 'B');
 assert.equal(h.signals[0].ms,30000);assert.equal(h.signals[1].ms,180000);
 assert.match(calls[0].url,/account=A/);assert.match(calls[1].url,/account=B/);assert.equal(calls[1].options.method,'POST');
});
test('API timeout and malformed write responses report unknown outcomes without retrying',async()=>{
 let calls=0;const h=setup(async(url,options)=>{calls++;options.signal.aborted=true;throw Error('aborted');});
 await assert.rejects(h.api('reply',{text:'hi'}),/操作结果未确认/);assert.equal(calls,1);
 const malformed=setup(async()=>({ok:true,json:async()=>{throw Error('invalid json');}}));
 await assert.rejects(malformed.api('reply',{}),/响应格式异常，操作结果未确认/);
 const disconnected=setup(async()=>{throw Error('offline');});await assert.rejects(disconnected.api('overview-view'),/连接中断/);
});
test('API retains authoritative server reply rejection but not unknown response errors',async()=>{
 const h=setup(async()=>({ok:false,status:400,json:async()=>({error:'已取消',rejected:true})}));
 await assert.rejects(h.api('reply',{}),e=>e.replyRejected===true&&e.message==='已取消');
 await assert.rejects(h.api('speech-retry',{}),e=>!e.replyRejected&&e.message==='已取消');
 const unauthorized=setup(async()=>({ok:false,status:401,json:async()=>({})}));await assert.rejects(unauthorized.api('overview-view'),/登录已过期/);
});
