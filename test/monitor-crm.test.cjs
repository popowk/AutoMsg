'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMonitor}=require('../src/gateway-monitor.cjs'),{compose}=require('../src/gateway.cjs'),{createReception}=require('../src/whatsapp.cjs');
test('gateway reconnect only when failed; stopped and QR states never restart',async()=>{
 let now=100000,state='FAILED',count=0;
 const a={phone:'99',kind:'gateway',gateway:{port:3000,session:'default',key:'key',autoReconnect:true}};
 const monitor=createMonitor({list:()=>[a],now:()=>now,fetchImpl:async(url)=>{if(url.endsWith('/restart')){count++;return {ok:true,status:200};}return {ok:true,json:async()=>({status:state})};}});
 await monitor.tick();assert.equal(count,1);await monitor.tick();assert.equal(count,1);
 now+=30001;state='SCAN_QR_CODE';await monitor.tick();assert.equal(count,1);
 state='STOPPED';await monitor.tick();assert.equal(count,1);
 state='WORKING';await monitor.tick();assert.equal(monitor.get('99').attempts,0);monitor.close();
 assert.deepEqual(compose(a.gateway).services.waha.ports,['127.0.0.1:3000:3000']);
});
test('deduplicated unread, mark only selected messages and filter',()=>{
 const clock=1800000000000,phone='123456789',s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 const msg=id=>({id,from:phone,name:'Customer',text:'hello',timestamp:clock});
 s.enqueue([msg('a'),msg('a'),msg('b')]);assert.equal(s.unreadCount().messages,2);assert.equal(s.search('','','',1,true)[0].unread,2);
 assert.equal(s.markRead(phone,['a']),1);assert.equal(s.unreadCount().messages,1);assert.equal(s.markRead(phone,['a']),0);
 s.markRead(phone,['b']);assert.equal(s.search('','','',1,true).length,0);assert.equal(s.summary().messages.length,2);s.close();
});
