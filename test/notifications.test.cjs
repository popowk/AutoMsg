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

test('DingTalk settings preserve secrets without exposing them and restrict signing target',()=>{
 const {publicNotification,signedURL}=require('../src/notifications.cjs'),{createHmac}=require('node:crypto');
 const url='https://oapi.dingtalk.com/robot/send?access_token=fake&sign=old&timestamp=1',secret='SEC_test_secret';
 const settings=validateNotification({enabled:true,url,format:'dingtalk',secret});
 const timestamp=1800000000000,actual=new URL(signedURL(settings,timestamp));
 assert.equal(actual.searchParams.get('access_token'),'fake');
 assert.equal(actual.searchParams.get('timestamp'),String(timestamp));
 assert.equal(actual.searchParams.get('sign'),createHmac('sha256',secret).update(timestamp+'\n'+secret).digest('base64'));
 assert.equal(publicNotification(settings).signed,true);
 assert.equal(publicNotification(settings).url,undefined);assert.equal(publicNotification(settings).secret,undefined);
 assert.equal(validateNotification({enabled:true,format:'dingtalk'},settings).secret,secret);
 assert.equal(validateNotification({enabled:true,format:'dingtalk',clearSecret:true},settings).secret,'');
 assert.equal(validateNotification({enabled:false,format:'dingtalk',clear:true},settings).url,'');
 assert.throws(()=>validateNotification({enabled:true,format:'dingtalk',url:'https://example.test/robot/send?access_token=fake',secret}));
 assert.throws(()=>signedURL({...settings,url:'https://example.test/robot/send?access_token=fake'}));
});
test('DingTalk text notification includes customer details and rejects HTTP 200 business errors',async()=>{
 const {sendNotification}=require('../src/notifications.cjs');
 const settings=validateNotification({enabled:true,format:'dingtalk',url:'https://oapi.dingtalk.com/robot/send?access_token=fake'});
 const msg={account:'sales',name:'客户',phone:'12345',id:'m',body:'需要报价',received:1800000000000};
 const data=payload(msg,'dingtalk');
 assert.equal(data.msgtype,'text');assert.equal(data.at.isAtAll,false);
 for(const item of ['sales','客户','12345','需要报价','时间'])assert.ok(data.text.content.includes(item));
 assert.ok(Buffer.byteLength(payload({...msg,body:'中'.repeat(8192)},'dingtalk').text.content)<=19000);
 await sendNotification(settings,msg,async(url,opts)=>{assert.equal(opts.redirect,'error');assert.deepEqual(JSON.parse(opts.body),data);return {ok:true,json:async()=>({errcode:0})};});
 await assert.rejects(sendNotification(settings,msg,async()=>({ok:true,json:async()=>({errcode:310000,errmsg:'secret details'})})),/钉钉返回错误/);
});
test('DingTalk sends one notification for duplicate inbound messages and marks business failure',async()=>{
 let calls=0;
 const settings=validateNotification({enabled:true,format:'dingtalk',url:'https://oapi.dingtalk.com/robot/send?access_token=fake'});
 const service=createReception({file:':memory:',getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>settings,fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({errcode:310000})};}});
 try{
  const msg={id:'m',from:'123456789',name:'Customer',text:'Hi',timestamp:Date.now()};
  service.enqueue([msg,msg]);for(let i=0;i<20&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls,1);assert.equal(service.summary().messages[0].notification_state,'failed');
 }finally{service.close();}
});

test('webhook identifies resolved international numbers, source, media type and human account name',()=>{
 const m={account:'9812345',accountName:'海外销售',name:'Customer',phone:'lid:12345678',phone_number:'60123456789',id:'m',body:'',attachment:JSON.stringify({kind:'image',raw:'private image locator'}),referral:'',customer_referral:JSON.stringify({type:'ad',sourceId:'ad1',clickId:'private click id'}),received:1800000000000};
 const p=payload(m,'json');assert.equal(p.account_id,m.account);assert.equal(p.account_name,m.accountName);
 assert.equal(p.customer_id,m.phone);assert.equal(p.customer_phone,m.phone_number);assert.equal(p.customer_country,'马来西亚');assert.equal(p.customer_calling_code,'+60');assert.equal(p.customer_source,'ad');assert.equal(p.message_source,'unknown');assert.equal(p.message_type,'image');
 assert.doesNotMatch(JSON.stringify(p),/private image locator|private click id/);
 const text=payload(m,'dingtalk').text.content;
 for(const value of ['海外销售','+60123456789','马来西亚','广告客户','[图片]'])assert.ok(text.includes(value));
 const unknown={...m,phone_number:'',customer_referral:''};assert.equal(payload(unknown,'json').customer_phone,'');assert.equal(payload(unknown,'json').customer_country,'');assert.match(payload(unknown,'feishu').content.text,/号码：未知/);
 const voice={...m,body:'hello',attachment:JSON.stringify({kind:'audio'})};assert.match(payload(voice,'feishu').content.text,/\[语音\] hello/);
});
test('real notification worker joins resolved contact number and first referral without waiting for image AI',async()=>{
 const calls=[],clock=1800000000000;
 const s=createReception({file:':memory:',now:()=>clock,account:'9812345',getAccountName:()=>'销售账号',getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>({enabled:true,url:'https://example.test/webhook',format:'json'}),fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true};}});
 try{
  const from='lid:12345678',msg={from,name:'Customer',timestamp:clock,phoneNumber:'60123456789'};
  s.enqueue([{...msg,id:'first',text:'Hello',referral:{type:'ad',sourceId:'ad1'}},{...msg,id:'image',phoneNumber:'',text:'',attachment:{kind:'image',mime:'image/png'}}]);
  for(let i=0;i<30&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,2);assert.equal(calls[1].customer_phone,'60123456789');assert.equal(calls[1].customer_country,'马来西亚');assert.equal(calls[1].customer_source,'ad');assert.equal(calls[1].message_source,'unknown');assert.equal(calls[1].account_name,'销售账号');assert.equal(calls[1].message_type,'image');
 }finally{s.close();}
});
