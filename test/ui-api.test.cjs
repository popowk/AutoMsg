'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const code=source.slice(source.indexOf('async function api('),source.indexOf('// Global settings'));
function setup(fetch){
 const signals=[];
 const api=new Function('fetch','requestSignals','URLSearchParams','signals',`let account='A';${code};return api;`)(fetch,{timeout:ms=>{const signal={aborted:false,ms};signals.push(signal);return signal;}},URLSearchParams,signals);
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

function legacyWebView(fetch){
 const timers=new Map();
 const helpers=source.slice(source.indexOf('const requestSignals='),source.indexOf('async function api('));
 const app=new Function('fetch','globalThis','AbortController','setTimeout','clearTimeout',
  `let account='';${helpers}${code};return {api,requestSignals};`)(fetch,{AbortSignal:{}},AbortController,
  (fn,ms)=>{timers.set(ms,fn);return ms;},ms=>timers.delete(ms));
 return {...app,timers};
}
test('legacy WebView can check login and clears its fallback timeout',async()=>{
 const h=legacyWebView(async(url,{signal})=>{
  assert.equal(signal.aborted,false);assert.ok(h.timers.has(30000));
  return {ok:true,json:async()=>({authenticated:false})};
 });
 assert.deepEqual(await h.api('auth'),{authenticated:false});
 assert.equal(h.timers.size,0);
});
test('legacy WebView cancels timed out writes without resending',async()=>{
 let calls=0;
 const h=legacyWebView((url,{signal})=>new Promise((resolve,reject)=>{
  calls++;signal.addEventListener('abort',()=>reject(Error('aborted')));
 }));
 const pending=h.api('reply',{text:'hello'});
 h.timers.get(180000)();
 await assert.rejects(pending,/操作结果未确认/);
 assert.equal(calls,1);assert.equal(h.timers.size,0);
});
test('legacy WebView forwards cancellation and detaches released listeners',()=>{
 const {requestSignals:s}=legacyWebView();
 const a=new AbortController(),b=new AbortController();
 const combined=s.any([a.signal,b.signal]),done=s.any([a.signal,b.signal]);
 s.release(done);b.abort();
 assert.equal(combined.aborted,true);assert.equal(done.aborted,false);
 assert.equal(s.any([a.signal,b.signal]).aborted,true);
 assert.equal(require('node:events').getEventListeners(a.signal,'abort').length,0);
});
