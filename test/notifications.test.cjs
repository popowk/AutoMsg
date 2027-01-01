'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs');
const {validateNotification,payload}=require('../src/notifications.cjs');
const {matchIntent,validateRules}=require('../src/rules.cjs');
test('one line per consecutive photo group without losing captions or structured events',()=>{
 const row=(id,body='')=>({id,phone:'123456789',body,received:1800000000000,attachment:'{"kind":"image"}'});
 const msg={...row('a'),handoffMinutes:1,handoffCount:5,handoffRecords:[row('b'),row('c','Serial label'),row('d'),row('e')]};
 assert.equal(payload(msg,'json').handoff_messages.length,5);
 for(const text of [payload(msg,'dingtalk').text.content,payload(msg,'feishu').content.text]){
  assert.match(text,/1–2．\[图片\] 2 张/);assert.match(text,/3．\[图片\] Serial label/);
  assert.match(text,/4–5．\[图片\] 2 张/);assert.doesNotMatch(text,/非文本消息/);
 }
});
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
 assert.equal(validateNotification({enabled:true,format:'dingtalk',url},settings).secret,secret);
 const newUrl='https://oapi.dingtalk.com/robot/send?access_token=new';
 const changed=validateNotification({enabled:true,format:'dingtalk',url:newUrl},settings);
 assert.equal(changed.secret,'');assert.equal(new URL(signedURL(changed)).searchParams.has('sign'),false);
 assert.equal(validateNotification({enabled:true,format:'dingtalk',url:newUrl,secret:'SEC_new_secret'},settings).secret,'SEC_new_secret');
 assert.equal(validateNotification({enabled:true,format:'dingtalk',url:newUrl,secret:'SEC_new_secret',clearSecret:true},settings).secret,'');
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

test('HTTP 429 retry is persisted, does not block newer messages, and respects the retry deadline',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-notify-')),file=path.join(root,'messages.sqlite');
 let time=1800000000000,service;const calls=[];
 const cfg={enabled:true,url:'https://example.test/webhook',format:'json'};
 const create=()=>createReception({file,now:()=>time,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>cfg,fetchImpl:async(url,opt)=>{
  const id=JSON.parse(opt.body).message_id;calls.push(id);
  if(id==='limited'&&calls.filter(x=>x===id).length===1)return {ok:false,status:429,headers:new Headers({'retry-after':'10'})};
  return {ok:true};
 }});
 const settle=async()=>{for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(service.idle(),true);};
 const state=id=>service.summary().messages.find(m=>m.id===id).notification_state;
 try{
  service=create();const msg={from:'123456789',name:'Customer',text:'Hi',timestamp:time};
  service.enqueue([{...msg,id:'limited'},{...msg,id:'next'}]);await settle();
  assert.deepEqual(calls,['limited','next']);assert.equal(state('limited'),'retry_wait');assert.equal(state('next'),'sent');
  service.close();service=create();time+=9999;service.recover();await settle();assert.equal(calls.length,2);
  time++;service.recover();await settle();assert.deepEqual(calls,['limited','next','limited']);assert.equal(state('limited'),'sent');
  service.recover();await settle();assert.equal(calls.length,3);
 }finally{service?.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('rate-limited notifications do not retry indefinitely or switch to a changed webhook',async()=>{
 let time=1800000000000,calls=0,cfg={enabled:true,url:'https://example.test/webhook',format:'json'};
 const s=createReception({file:':memory:',now:()=>time,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>cfg,fetchImpl:async()=>{calls++;return {ok:false,status:429};}});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 const msg={from:'123456789',name:'Customer',text:'Hi',timestamp:time};
 const state=id=>s.summary().messages.find(m=>m.id===id).notification_state;
 try{
  s.enqueue([{...msg,id:'max'}]);await settle();
  for(const delay of [5000,15000,45000]){time+=delay;s.recover();await settle();}
  assert.equal(calls,4);assert.equal(state('max'),'failed');
  s.enqueue([{...msg,id:'changed',timestamp:time}]);await settle();assert.equal(state('changed'),'retry_wait');
  cfg={...cfg,url:'https://other.example/webhook'};time+=5000;s.recover();await settle();
  assert.equal(calls,5);assert.equal(state('changed'),'failed');
 }finally{s.close();}
});
test('ambiguous delivery failure never triggers automatic replay',async()=>{
 let time=1800000000000,calls=0;
 const s=createReception({file:':memory:',now:()=>time,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>({enabled:true,url:'https://example.test/webhook',format:'json'}),fetchImpl:async()=>{calls++;throw Error('timeout');}});
 try{
  s.enqueue([{id:'timeout',from:'123456789',name:'Customer',text:'Hi',timestamp:time}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.summary().messages[0].notification_state,'uncertain');assert.equal(s.notificationFailures()[0].canRetry,false);assert.throws(()=>s.retryNotification('timeout'),/核对/);time+=60000;s.recover();
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls,1);
 }finally{s.close();}
});

test('voice recognition status does not confuse a reply delivery failure with a transcription failure',()=>{
 const msg={name:'Customer',phone:'123456789',id:'voice',body:'',attachment:JSON.stringify({kind:'audio'}),state:'failed',received:1800000000000};
 assert.equal(payload({...msg,error:'语音识别失败：服务暂不可用'},'json').recognition_status,'failed');
 assert.equal(payload({...msg,error:'HTTP 503'},'json').recognition_status,'unrecognized');
 assert.equal(payload({...msg,body:'Price please',error:'HTTP 503'},'json').recognition_status,'recognized');
});

test('webhook preserves original visual captions even for old unnormalized messages',()=>{
 const m={name:'Customer',phone:'123456789',id:'caption',body:'',received:1800000000000,attachment:JSON.stringify({kind:'video',caption:'Need a price'})};
 assert.equal(payload(m,'json').message,'Need a price');
 assert.match(payload(m,'dingtalk').text.content,/Need a price/);
 assert.match(payload(m,'feishu').content.text,/Need a price/);
 assert.equal(payload({...m,body:'Existing text'},'json').message,'Existing text');
});

test('notification shows the account in the title and keeps processing timing out of all payloads',()=>{
 const m={accountName:'Jovision',name:'Customer',phone:'123456789',id:'timing',body:'Hello',received:1800000000000,ingested_at:1800000005000,dispatchAt:1800000007500};
 const data=payload(m,'json');
 assert.equal(data.received_at,'2027-01-15T16:00:00.000+08:00');
 for(const key of ['queue_delay_ms','ingested_at','dispatch_at','delivered_at'])assert.equal(data[key],undefined,key);
 for(const type of ['dingtalk','feishu']){
  const render=payload(m,type),text=render.text?.content??render.content.text;
  assert.match(text,/^Jovision · WhatsApp 新消息/);
  assert.doesNotMatch(text,/本地接收|开始推送|等待|账号：Jovision/);
 }
});
test('notification worker distinguishes platform timestamp from local ingestion',async()=>{
 const clock=1800000000000,calls=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>({enabled:true,url:'https://example.test/webhook',format:'json'}),fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true};}});
 try{
  s.enqueue([{id:'timing',from:'123456789',name:'Customer',text:'Hi',timestamp:clock-5000}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,1);assert.equal(calls[0].received_at,'2027-01-15T15:59:55.000+08:00');assert.equal(calls[0].queue_delay_ms,undefined);
  const log=s.utilities.tasks().find(row=>row.stage==='webhook'&&row.event_id==='timing');
  assert.equal(log.detail,'Webhook 1 · 本地接收：2027-01-15 16:00:00.000 · 开始推送：2027-01-15 16:00:00.000 · 等待 0.0 秒');
 }finally{s.close();}
});

test('Hindi and Urdu explicit intent phrases match configured local rules before optional cloud classification',()=>{
 const rules=validateRules([
  {id:'purchase',intent:'purchase',keywords:['buy','price','quote'],mode:'contains',priority:1,reply:'Purchase'},
  {id:'dealer',intent:'distributor',keywords:['distributor'],mode:'contains',priority:1,reply:'Dealer'},
  {id:'catalog',intent:'catalog',keywords:['catalog'],mode:'contains',priority:1,reply:'Catalog'},
  {id:'support',intent:'support',keywords:['support','repair','broken'],mode:'contains',priority:1,reply:'Support'},
  {id:'oem',intent:'OEM/ODM',keywords:['oem'],mode:'contains',priority:1,reply:'OEM'}
 ]);
 for(const [message,id] of [
  ['मुझे सीसीटीवी कैमरे खरीदने हैं, कीमत बताइए','purchase'],
  ['مجھے سی سی ٹی وی کیمرے خریدنے ہیں، قیمت بتائیں','purchase'],
  ['मैं आपके उत्पादों का अधिकृत वितरक बनना चाहता हूँ','dealer'],
  ['میں آپ کی مصنوعات کا مجاز تقسیم کار بننا چاہتا ہوں','dealer'],
  ['कृपया अपना उत्पाद कैटलॉग भेजें','catalog'],
  ['براہ کرم مصنوعات کی فہرست بھیجیں','catalog'],
  ['मेरा कैमरा खराब है, मरम्मत में मदद चाहिए','support'],
  ['میرا کیمرا خراب ہے، مرمت میں مدد چاہیے','support'],
  ['क्या आप हमारे ब्रांड के नाम से कैमरे बना सकते हैं?','oem'],
  ['کیا آپ ہمارے اپنے برانڈ کے نام سے کیمرے بنا سکتے ہیں؟','oem']
 ])assert.equal(matchIntent(message,rules)?.id,id,message);
 for(const message of ['नमस्ते','شکریہ','खरीदने नहीं हैं','تقسیم کار نہیں بننا','कीमत मत बताइए'])assert.equal(matchIntent(message,rules),null,message);
 const exact=validateRules([{id:'exact',intent:'purchase',keywords:['price'],mode:'exact',priority:1,reply:'Exact'}]);
 assert.equal(matchIntent('कीमत बताइए',exact),null);
 const excluded=validateRules([{id:'purchase',intent:'purchase',keywords:['price'],exclusions:['सीसीटीवी'],mode:'contains',priority:1,reply:'Purchase'}]);
 assert.equal(matchIntent('सीसीटीवी की कीमत बताइए',excluded),null);
});

test('first native LID notification waits briefly for verified phone mapping and uses latest identity',async()=>{
 const calls=[],clock=1800000000000,alias='lid:123456789012345';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[],getNotification:()=>({enabled:true,url:'https://example.test/hook',format:'json'}),fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true};}});
 try{
  const m={id:'identity',from:alias,name:alias,text:'Need a price',timestamp:clock,referral:{type:'ad'}};
  s.enqueue([m]);assert.equal(calls.length,0);
  s.learnNumber(alias,'9779812345678');
  s.enqueue([{...m,name:'Customer Nepal'}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);assert.equal(calls.length,1);
  assert.equal(calls[0].customer_phone,'9779812345678');assert.equal(calls[0].customer_country,'尼泊尔');assert.equal(calls[0].customer_id,alias);assert.equal(calls[0].customer_name,'Customer Nepal');assert.equal(calls[0].customer_source,'ad');
  s.enqueue([{...m,id:'later',timestamp:clock+1}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.conversation(alias).customer.name,'Customer Nepal');assert.equal(calls[1].customer_name,'Customer Nepal');
 }finally{s.close();}
});
test('unresolved LID is not interpreted as a phone or displayed as a customer name',()=>{
 const m={id:'unknown',phone:'lid:123456789012345',name:'lid:123456789012345',body:'Hello',received:1800000000000};
 const p=payload(m,'json');assert.equal(p.customer_name,'未命名客户');assert.equal(p.customer_phone,'');assert.equal(p.customer_id,m.phone);
 assert.match(payload(m,'dingtalk').text.content,/号码：未知/);assert.doesNotMatch(payload(m,'dingtalk').text.content,/lid:/);
});

test('notification login link is opt-in and appended without exposing password',()=>{
 const url='https://example.test/webhook',link='http://localhost:8765/#chat='+'a'.repeat(64);
 const defaults=validateNotification({enabled:true,url,format:'json'});
 assert.equal(defaults.loginLink,false);
 const enabled=validateNotification({enabled:true,url,format:'json',loginLink:true},defaults);assert.equal(enabled.loginLink,true);
 assert.equal(validateNotification({enabled:false,format:'json',clear:true},enabled).loginLink,false);
 const message={id:'test-link',phone:'123456789',name:'Customer',body:'Hello',received:1800000000000,chatUrl:link};
 assert.equal(payload(message,'json').chat_url,link);
 assert.equal(payload(message,'json').chat_link_valid_minutes,10080);
 assert.ok(payload(message,'dingtalk').text.content.includes('打开聊天（7 天内自动分配一次，需登录）'));
 assert.ok(payload(message,'feishu').content.text.includes('打开聊天（7 天内自动分配一次，需登录）'));
 assert.ok(payload(message,'dingtalk').text.content.endsWith(link));
 assert.ok(payload(message,'feishu').content.text.endsWith(link));
 assert.equal(payload({...message,chatUrl:''},'json').chat_url,undefined);
 const large=payload({...message,body:'测'.repeat(18000)},'dingtalk').text.content;assert.ok(large.endsWith(link));assert.ok(Buffer.byteLength(large,'utf8')<=19000);
});

test('notification capabilities are local, account-specific, one-use and expire',()=>{
 let clock=1000000;
 const config={password:'hash',notification:{enabled:true,loginLink:true}};
 const {issue,consume}=require('../src/notification-links.cjs').createNotificationLinks({
   getConfig:()=>config,getOrigin:()=>'http://localhost:8765',activeAccount:id=>id==='active',now:()=>clock
 });
 assert.equal(issue('archived','123456789'),'');assert.equal(issue('unknown','123456789'),'');
 const link=issue('active','123456789'),token=link.split('#chat=')[1],origin='http://localhost:8765';
 assert.equal(token.length,64);assert.match(token,/^[a-f0-9]{64}$/);
 assert.equal(consume(token,'http://localhost:9876',true),null);assert.equal(consume(token,origin,false),null);
 const row=consume(token,origin,true);assert.equal(row.account,'active');assert.equal(row.phone,'123456789');assert.equal(consume(token,origin,true),null);
 const expired=issue('active','123456789').split('#chat=')[1];clock+=7*86400000;assert.equal(consume(expired,origin,true),null);
 const revoked=issue('active','123456789').split('#chat=')[1];config.notification.loginLink=false;assert.equal(consume(revoked,origin,true),null);assert.equal(issue('active','123456789'),'');
});

test('explicit provider rejection can be manually retried once to the same target; unknown or changed targets cannot',async()=>{
 const clock=1800000000000;let cfg={enabled:true,url:'https://example.test/hook',format:'json'},calls=0,reject=true;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>cfg,fetchImpl:async()=>{calls++;return reject?{ok:false,status:403}:{ok:true};}});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  s.enqueue([{id:'retry-me',from:'123456789',name:'Customer',text:'Hello',timestamp:clock}]);await settle();
  assert.equal(s.notificationFailures()[0].canRetry,true);
  const original=cfg;cfg={...cfg,url:'https://other.example/hook'};assert.equal(s.notificationFailures()[0].canRetry,false);assert.throws(()=>s.retryNotification('retry-me'),/核对/);
  cfg=original;reject=false;s.retryNotification('retry-me');await settle();assert.equal(calls,2);assert.equal(s.summary().messages[0].notification_state,'sent');assert.throws(()=>s.retryNotification('retry-me'),/核对/);
 }finally{s.close();}
});

test('two Webhook queues send independently and retry only the failed destination',async()=>{
 const clock=1800000000000;let primaryCalls=0,secondaryCalls=0,release,entered;
 const waiting=new Promise(r=>{entered=r;});
 let cfg={enabled:true,format:'json',url:'https://example.test/main',secondary:{enabled:true,format:'json',url:'https://example.test/second'}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>cfg,fetchImpl:async url=>{
  if(url===cfg.url){primaryCalls++;entered();return new Promise(r=>{release=r;});}
  secondaryCalls++;return secondaryCalls===1?{ok:false,status:403}:{ok:true};
 }});
 try{
  s.enqueue([{id:'two-targets',from:'123456789',name:'Customer',text:'Hello',timestamp:clock}]);
  await waiting;
  for(let i=0;i<100&&!s.notificationFailures().some(r=>r.destination==='secondary');i++)await new Promise(r=>setImmediate(r));
  assert.equal(primaryCalls,1);assert.equal(secondaryCalls,1);
  const row=s.notificationFailures().find(r=>r.destination==='secondary');assert.equal(row.canRetry,true);
  assert.throws(()=>s.retryNotification('two-targets','primary'),/核对/);
  s.retryNotification('two-targets','secondary');
  for(let i=0;i<100&&secondaryCalls<2;i++)await new Promise(r=>setImmediate(r));
  assert.equal(secondaryCalls,2);assert.equal(primaryCalls,1);
  release({ok:true});release=null;
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);assert.equal(s.notificationFailures().length,0);
  s.enqueue([{id:'two-targets',from:'123456789',name:'Customer',text:'Hello',timestamp:clock}]);
  assert.equal(primaryCalls,1);assert.equal(secondaryCalls,2);
 }finally{release?.({ok:true});s.close();}
});
test('secondary notification is independently enabled and settings conceal both webhook secrets',()=>{
 const {validateNotificationSet,publicNotificationSet}=require('../src/notifications.cjs');
 const s=validateNotificationSet({enabled:false,format:'json',url:'https://example.test/a',secondary:{enabled:true,format:'json',url:'https://example.test/b'}});
 const pub=publicNotificationSet(s);assert.equal(pub.enabled,false);assert.equal(pub.secondary.enabled,true);assert.equal(pub.secondary.url,undefined);
 assert.equal(validateNotificationSet({enabled:false,format:'json'},s).secondary.url,s.secondary.url);
 assert.throws(()=>validateNotificationSet({enabled:true,format:'json',url:s.secondary.url},s),/不能相同/);
});

test('link settings round-trip independently and invalid durations cannot extend access',()=>{
 const {validateNotificationSet,publicNotificationSet}=require('../src/notifications.cjs');
 const base={enabled:true,format:'json',url:'https://example.test/a',loginLink:true};
 const saved=validateNotificationSet({...base,loginLinkMinutes:30,secondary:{...base,url:'https://example.test/b',loginLinkMinutes:720}});
 const pub=publicNotificationSet(validateNotificationSet(base,saved));
 assert.equal(pub.loginLinkMinutes,30);assert.equal(pub.secondary.loginLinkMinutes,720);
 assert.equal(publicNotificationSet().loginLinkMinutes,10080);
 assert.equal(publicNotificationSet({loginLinkMinutes:99999}).loginLinkMinutes,10080);
 assert.equal(validateNotification({clear:true,format:'json'},saved).loginLinkMinutes,10080);
 for(const value of [null,'10',true,{},[],0,-1,3.5,1441,Infinity,NaN])assert.throws(()=>validateNotification({...base,loginLinkMinutes:value}),/有效期/);
 const html=require('node:fs').readFileSync(require.resolve('../src/index.html'),'utf8');
 for(const id of ['notify-login-link-minutes','notify-secondary-link-minutes']){
  const select=html.split('id="'+id+'"')[1].split('</select>')[0];
  assert.match(select,/value="10080" selected/);
  const values=[...select.matchAll(/option value="(\d+)"/g)].map(m=>Number(m[1]));
  assert.deepEqual(values,id==='notify-login-link-minutes'?[60,720,10080]:[5,10,30,60,120,360,720,10080]);
  for(const value of values)assert.equal(validateNotification({...base,loginLinkMinutes:value}).loginLinkMinutes,value);
 }
});

test('primary and secondary links expire independently at the exact millisecond and revoke separately',()=>{
 let time=0;
 const settings={enabled:true,loginLink:true,loginLinkMinutes:1440,secondary:{enabled:true,loginLink:true,loginLinkMinutes:5}};
 const origin='http://localhost:8765',links=require('../src/notification-links.cjs').createNotificationLinks({
  getConfig:()=>({password:{},notification:settings}),getOrigin:()=>origin,activeAccount:()=>true,now:()=>time
 });
 const issue=slot=>links.issue('A','123',slot).split('#chat=')[1],consume=t=>links.consume(t,origin,true);
 const long=issue('primary'),short=issue('secondary'),early=issue('secondary'),late=issue('primary');
 assert.equal(issue('unknown'),undefined);
 time=300000-1;assert.ok(consume(early));assert.equal(consume(early),null);
 time++;links.sweep();assert.equal(links.size(),2);assert.equal(consume(short),null);
 settings.secondary.loginLink=false;assert.equal(issue('secondary'),undefined);
 time=7*86400000-1;assert.ok(consume(long));time++;assert.equal(consume(late),null);
 settings.secondary.loginLink=true;const revoked=issue('secondary');settings.secondary.loginLink=false;
 assert.equal(consume(revoked),null);assert.equal(links.size(),0);
 const old=issue('primary');links.clear();assert.equal(consume(old),null);
});

test('72 simulated hours of mixed TTL traffic stay bounded and idle sweep frees unused tokens',()=>{
 let time=0;
 const origin='http://localhost:8765',notification={enabled:true,loginLink:true,loginLinkMinutes:1440,secondary:{enabled:true,loginLink:true,loginLinkMinutes:5}};
 const links=require('../src/notification-links.cjs').createNotificationLinks({getConfig:()=>({password:{},notification}),getOrigin:()=>origin,activeAccount:()=>true,now:()=>time});
 const oldest=links.issue('A','123').split('#chat=')[1];
 for(let h=0;h<72;h++){
  time=h*3600000;
  for(let i=0;i<256;i++){links.issue('A','123');links.issue('B','456','secondary');}
  assert.ok(links.size()<=4096);
  if(h===18)assert.equal(links.consume(oldest,origin,true),null);
 }
 time+=7*86400000;links.sweep();assert.equal(links.size(),0);
});

test('both queued destinations receive their own login link, duration and provider label',async()=>{
 const clock=1800000000000,requests=new Map(),links=[];
 const cfg={enabled:true,url:'https://example.test/main',format:'json',loginLink:true,loginLinkMinutes:30,
  secondary:{enabled:true,url:'https://example.test/second',format:'json',loginLink:true,loginLinkMinutes:360}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>cfg,
  issueNotificationLink:(phone,slot)=>{links.push([phone,slot]);return 'http://localhost:8765/#chat='+slot;},
  fetchImpl:async(url,opt)=>{requests.set(url,JSON.parse(opt.body));return {ok:true};}});
 try{
  s.enqueue([{id:'linked',from:'123456789',name:'Customer',text:'Hello',timestamp:clock}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(links.sort(),[['123456789','primary'],['123456789','secondary']]);
  for(const [target,slot] of [[cfg,'primary'],[cfg.secondary,'secondary']]){
   const data=requests.get(target.url);
   assert.equal(data.chat_link_valid_minutes,target.loginLinkMinutes);assert.ok(data.chat_url.endsWith('#chat='+slot));
   const msg={phone:'123456789',body:'Hello',received:clock,chatUrl:data.chat_url,chatLinkMinutes:target.loginLinkMinutes};
   for(const text of [payload(msg,'dingtalk').text.content,payload(msg,'feishu').content.text]){
    assert.ok(text.includes(slot==='primary'?'30 分钟内自动分配一次，需登录':'6 小时内自动分配一次，需登录'));assert.ok(text.endsWith(data.chat_url));
   }
   assert.equal(payload({...msg,chatUrl:''},'json').chat_link_valid_minutes,undefined);
  }
 }finally{s.close();}
});

test('the opaque destination survives single-use, expiry, revocation and restart but never reauthorizes login',()=>{
 const {createNotificationLinks}=require('../src/notification-links.cjs'),key=Buffer.alloc(32,13);
 const config={password:{},notification:{enabled:true,loginLink:true,loginLinkMinutes:1440}};
 const origin='http://localhost:8765';
 let now=100000;
 const make=()=>createNotificationLinks({getConfig:()=>config,getOrigin:()=>origin,activeAccount:()=>true,getTargetKey:()=>key,now:()=>now});
 const parse=url=>{const [,chat,target]=/^#c=([\w-]{43})\.(v1\.[\w-]+)$/.exec(new URL(url).hash);return {chat,target};};
 const a=make(),one=parse(a.issue('account-1','lid:1020304')),two=parse(a.issue('account-2','12345678'));
 assert.doesNotMatch(one.target,/account-1|1020304/);
 assert.equal(Buffer.from(one.chat,'base64url').length,32);
 assert.equal((origin+'/#chat='+'x'.repeat(64)+'&target='+one.target).length-(origin+'/#c='+one.chat+'.'+one.target).length,31);
 const target=a.resolve(one.target);
 assert.deepEqual(target,{account:'account-1',phone:'lid:1020304'});
 assert.equal(a.consume(one.chat,origin,true),null);
 assert.equal(a.consume(one.chat,origin,false,target),null);
 assert.equal(a.consume(one.chat,origin+':invalid',true,target),null);
 assert.equal(a.consume(one.chat,origin,true,a.resolve(two.target)),null);
 assert.deepEqual(a.consume(one.chat,origin,true,target),target);
 assert.equal(a.consume(one.chat,origin,true,target),null);
 assert.deepEqual(a.resolve(one.target),target);
 now+=7*86400000;a.sweep();assert.equal(a.consume(two.chat,origin,true,a.resolve(two.target)),null);
 config.notification.loginLink=false;a.clear();
 assert.deepEqual(make().resolve(two.target),{account:'account-2',phone:'12345678'});
 assert.equal(make().consume(two.chat,origin,true),null);
 assert.equal(a.resolve(one.target.replace(/^(v1\.)(.)/,(_,p,c)=>p+(c==='X'?'Z':'X'))),null);
});

test('restart quarantines in-flight webhook acknowledgments and retries only the confirmed rejection',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-webhook-restart-')),file=path.join(root,'messages.sqlite');
 let clock=1800000000000,service;
 const calls=[],cfg={enabled:true,format:'json',url:'https://example.test/main',secondary:{enabled:true,format:'json',url:'https://example.test/second'}};
 const make=()=>createReception({file,now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],getNotification:()=>cfg,fetchImpl:async(url,opt)=>{
  const id=JSON.parse(opt.body).message_id,slot=url===cfg.url?'primary':'secondary';calls.push([slot,id]);
  return slot==='primary'&&id==='limited'&&calls.filter(x=>x[0]===slot&&x[1]===id).length===1?{ok:false,status:429}: {ok:true};
 }});
 const settle=async()=>{for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(service.idle(),true);};
 try{
  service=make();
  const message={from:'123456789',name:'Customer',text:'Hi',timestamp:clock};
  service.enqueue([{...message,id:'interrupted'},{...message,id:'limited'}]);await settle();
  assert.equal(calls.length,4);
  service.close();service=null;
  // Recreate the durable marker left by a crash after dispatch but before ACK.
  const db=new DatabaseSync(file);
  try{
   assert.equal(db.prepare("UPDATE notifications SET state='sending' WHERE message_id='interrupted' AND state='sent'").run().changes,1);
   assert.equal(db.prepare("SELECT state FROM notifications_secondary WHERE message_id='interrupted'").get().state,'sent');
   assert.equal(db.prepare("SELECT state FROM notifications WHERE message_id='limited'").get().state,'retry_wait');
  }finally{db.close();}
  clock+=4999;service=make();service.recover();await settle();
  const interrupted=service.notificationFailures().find(x=>x.message_id==='interrupted');
  assert.deepEqual([interrupted.destination,interrupted.state,interrupted.canRetry],['primary','interrupted',false]);
  assert.throws(()=>service.retryNotification('interrupted'),/核对/);assert.equal(calls.length,4);
  clock+=1;service.recover();await settle();
  assert.deepEqual(calls.slice(4),[['primary','limited']]);
  service.recover();await settle();assert.equal(calls.length,5);
 }finally{service?.close();fs.rmSync(root,{recursive:true,force:true});}
});
