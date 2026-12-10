'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs');
const {validateNotification,payload}=require('../src/notifications.cjs');
const {matchIntent,validateRules}=require('../src/rules.cjs');
test('all-keyword and exclusions rule',()=>{
 const rules=validateRules([{id:'r',intent:'wholesale',keywords:['camera','price'],exclusions:['repair'],reply:'Quantity?',mode:'all',priority:5}]);
 assert.equal(matchIntent('CAMERA price',rules).id,'r');assert.equal(matchIntent('camera',rules),null);assert.equal(matchIntent('camera price repair',rules),null);
});
test('notification validation and customer name payload',()=>{
 assert.throws(()=>validateNotification({enabled:true,url:'http://example.test',format:'json'}));
 const m={name:'Customer',phone:'12345',id:'m',body:'Hi',received:1800000000000};
 assert.equal(payload(m,'json').customer_name,'Customer');assert.match(payload(m,'feishu').content.text,/Customer/);
});
test('one notification per message even with automatic replies disabled',async()=>{
 const calls=[],clock=1800000000000;
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>({enabled:true,url:'https://example.test/webhook',format:'json'}),fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true};}});
 const msg={id:'m1',from:'123456789',name:'Customer',text:'Hi',timestamp:clock};
 service.enqueue([msg,msg]);await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,1);assert.equal(calls[0].customer_name,'Customer');assert.equal(service.summary().messages[0].notification_state,'sent');service.close();
});
