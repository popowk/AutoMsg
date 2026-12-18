'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createReception}=require('../src/whatsapp.cjs'),{validateNotification,publicNotification,payload}=require('../src/notifications.cjs');
const baseline=1800000000000,phone='123456789',primary='https://fixture.test/webhook',secondary='https://fixture.test/other';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({file=':memory:',minutes=1,alternate=false,clock=baseline,beforeReply,respond}={}){
 const sent=[];
 let cfg={enabled:true,url:primary,format:'json',handoffReminder:true,handoffMinutes:minutes,...(alternate?{secondary:{enabled:true,url:secondary,format:'json'}}:{})};
 const s=createReception({file,now:()=>clock,getSettings:()=>({kind:'native',phone:'11111',enabled:false,nativeReady:()=>true,nativeSend:async(...args)=>{if(beforeReply)await beforeReply(...args);return {ok:true,id:'fixture-confirmed-reply'};}}),getRules:()=>[],getNotification:()=>cfg,fetchImpl:async(url,opts)=>{sent.push({url,data:JSON.parse(opts.body)});return respond?.(sent.at(-1))??{ok:true};}});
 const message=(id,extra={})=>({id,from:phone,name:'Customer',text:'Inbound '+id,timestamp:clock,...extra});
 return {s,sent,message,configure:changes=>{cfg={...cfg,...changes};},async move(ms){clock=baseline+ms;s.recover();for(let i=0;i<12;i++)await tick();},async takeOver(address=phone){s.enqueue([message('first',{from:address})]);await tick();s.pause(address,true);}};
}
test('well-bounded waiting time defaults to 1 minute; legacy does not opt in',()=>{
 const input={enabled:true,url:primary,format:'json'};
 const old=validateNotification(input);
 assert.equal(old.handoffReminder,false);assert.equal(old.handoffMinutes,1);
 const selected=validateNotification({...input,handoffReminder:true,handoffMinutes:7});
 assert.equal(publicNotification(selected).handoffMinutes,7);
 assert.equal(validateNotification(input,selected).handoffReminder,true);
 for(const value of [0,61,1.5,'5',null])assert.throws(()=>validateNotification({...input,handoffMinutes:value}));
 const json=payload({handoffMinutes:3},'json');
 assert.equal(json.event,'whatsapp.inbound');assert.equal(json.handoff_unanswered,true);assert.equal(json.handoff_wait_minutes,3);
 assert.match(payload({handoffMinutes:3},'feishu').content.text,/3 分钟未回复/);
 assert.equal(payload({},'json').handoff_unanswered,undefined);
});
test('wait applies only after takeover and per destination, and duplicates do not re-send',async()=>{
 const f=fixture({minutes:2,alternate:true});
 try{
  await f.takeOver();assert.equal(f.sent.length,2);
  await f.move(1000);const msg=f.message('waiting');f.s.enqueue([msg,msg]);await tick();
  assert.deepEqual(f.sent.slice(2).map(m=>m.url),[secondary]);
  assert.equal(f.s.summary().messages.find(m=>m.id==='waiting').notification_state,'handoff_wait');
  await f.move(120999);assert.equal(f.sent.length,3);
  await f.move(121000);assert.equal(f.sent.length,4);
  assert.equal(f.sent[3].url,primary);assert.equal(f.sent[3].data.handoff_wait_minutes,2);
  f.s.enqueue([msg]);await f.move(130000);assert.equal(f.sent.length,4);
 }finally{f.s.close();}
});
test('confirmed AutoMsg reply, mapped phone reply, and resuming automation cancel waiting reminders',async()=>{
 const f=fixture();
 try{
  await f.takeOver();await f.move(1000);f.s.enqueue([f.message('manual')]);
  await f.move(2000);
  const reply=await f.s.manualReply(phone,'Test manual','1234567890abcdef1234567890abcdef');
  assert.equal(reply.state,'sent');
  await f.move(61000);
  assert.equal(f.s.summary().messages.find(m=>m.id==='manual').notification_state,'cancelled');
  await f.move(62000);f.s.enqueue([f.message('resume')]);
  await f.move(63000);f.s.pause(phone,false);
  await f.move(122000);assert.equal(f.s.summary().messages.find(m=>m.id==='resume').notification_state,'cancelled');
  const lid='lid:55555555';
  f.s.enqueue([f.message('alias-initial',{from:lid,phoneNumber:phone})]);await f.move(123000);f.s.pause(lid,true);
  await f.move(124000);f.s.enqueue([f.message('alias',{from:lid,phoneNumber:phone})]);
  await f.move(125000);f.s.enqueue([{...f.message('reply-from-linked-device'),outgoing:true}]);
  await f.move(184000);assert.equal(f.s.summary().messages.find(m=>m.id==='alias').notification_state,'cancelled');
  assert.deepEqual(f.sent.map(m=>m.data.message_id),['first','alias-initial']);
 }finally{f.s.close();}
});
test('wait survives restart; calls and historical imports do not create delayed reminders',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-handoff-')),file=path.join(root,'messages.sqlite');
 const first=fixture({file});
 try{
  await first.takeOver();
  await first.move(1000);
  first.s.enqueue([first.message('waiting'),first.message('old',{history:true}),first.message('call',{text:'',attachment:{kind:'voice_call',name:'语音来电'}})]);await first.move(2000);
  assert.deepEqual(first.sent.map(m=>m.data.message_id),['first','call']);
  first.s.close();
  const after=fixture({file,clock:baseline+3000});
  try{
   await after.move(60999);assert.equal(after.sent.length,0);
   await after.move(61000);assert.deepEqual(after.sent.map(m=>m.data.message_id),['waiting']);
   await after.move(62000);assert.equal(after.sent.length,1);
  }finally{after.s.close();}
 }finally{first.s.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('turning the option off suppresses an existing wait without affecting later normal notices',async()=>{
 const f=fixture();
 try{
  await f.takeOver();await f.move(1000);f.s.enqueue([f.message('waiting')]);
  f.configure({handoffReminder:false});
  await f.move(61000);
  assert.equal(f.s.summary().messages.find(m=>m.id==='waiting').notification_state,'cancelled');
  f.s.enqueue([f.message('normal')]);await tick();
  assert.deepEqual(f.sent.map(m=>m.data.message_id),['first','normal']);
 }finally{f.s.close();}
});

test('one fixed reminder per unanswered window; confirmed reply starts a fresh window',async()=>{
 const f=fixture({alternate:true});
 try{
  await f.takeOver();
  await f.move(1000);f.s.enqueue([f.message('answered-a')]);
  await f.move(2000);f.s.enqueue([f.message('answered-b')]);
  await f.move(3000);
  assert.equal((await f.s.manualReply(phone,'Confirmed','1234567890abcdef1234567890abcdef')).state,'sent');
  await f.move(4000);f.s.enqueue([f.message('new-a')]);
  await f.move(5000);f.s.enqueue([f.message('new-b')]);
  await f.move(63999);assert.deepEqual(f.sent.filter(m=>m.url===primary).map(m=>m.data.message_id),['first']);
  await f.move(64000);
  const sent=f.sent.filter(m=>m.url===primary);
  assert.deepEqual(sent.map(m=>m.data.message_id),['first','new-a']);
  const data=sent.at(-1).data;
  assert.equal(data.message,'Inbound new-a');assert.equal(data.handoff_message_count,2);
  assert.deepEqual(data.handoff_messages.map(x=>x.message_id),['new-a','new-b']);
  assert.deepEqual(f.sent.filter(m=>m.url===secondary).map(m=>m.data.message_id),['first','answered-a','answered-b','new-a','new-b']);
 }finally{f.s.close();}
});
test('batch survives restart, remains fixed through 429, and keeps next window separate',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-handoff-batch-')),file=path.join(root,'messages.sqlite');
 const a=fixture({file});
 try{
  await a.takeOver();await a.move(1000);a.s.enqueue([a.message('batch-a')]);
  await a.move(2000);a.s.enqueue([a.message('batch-b',{attachment:{kind:'image',raw:'DO NOT EXPOSE',provider:'native'}})]);await tick();a.s.close();
  let rejected=false;
  const b=fixture({file,clock:baseline+3000,respond(m){if(m.data.message_id==='batch-a'&&!rejected){rejected=true;return {ok:false,status:429};}}});
  try{
   await b.move(60999);assert.equal(b.sent.length,0);
   await b.move(61000);assert.equal(b.sent.length,1);
   b.s.enqueue([b.message('fresh')]);await b.move(65999);assert.equal(b.sent.length,1);
   await b.move(66000);assert.equal(b.sent.length,2);
   const [one,two]=b.sent.map(x=>x.data);
   assert.deepEqual(one,two);
   assert.deepEqual(two.handoff_messages.map(m=>m.message_id),['batch-a','batch-b']);
   assert.equal(two.handoff_messages[1].message_type,'image');
   assert.doesNotMatch(JSON.stringify(two),/DO NOT EXPOSE/);
   await b.move(121000);assert.deepEqual(b.sent.map(x=>x.data.message_id),['batch-a','batch-a','fresh']);
  }finally{b.s.close();}
 }finally{a.s.close();fs.rmSync(root,{force:true,recursive:true});}
});
test('DingTalk and Feishu show bounded aggregate text, without dropping the existing first JSON message',()=>{
 const source={id:'one',body:'First',handoffMinutes:1,handoffCount:15,handoffRecords:[{id:'two',body:'第二',attachment:''}]};
 assert.equal(payload(source,'json').message,'First');assert.equal(payload(source,'json').handoff_message_count,15);
 for(const x of [payload(source,'dingtalk').text.content,payload(source,'feishu').content.text]){
  assert.match(x,/合并 15 条来信：\n1．First\n2．第二\n其余 13 条/);
 }
});
test('same customer does not share a window between accounts, destinations, or takeover epochs',async()=>{
 const a=fixture({alternate:true}),b=fixture();
 try{
  a.configure({secondary:{enabled:true,url:secondary,format:'json',handoffReminder:true,handoffMinutes:2}});
  await Promise.all([a.takeOver(),b.takeOver()]);
  await a.move(1000);a.s.enqueue([a.message('old-epoch')]);
  await a.move(2000);a.s.pause(phone,false);
  await a.move(3000);a.s.pause(phone,true);
  await a.move(4000);a.s.enqueue([a.message('shared-a')]);
  await a.move(5000);a.s.enqueue([a.message('shared-b')]);
  await b.move(3000);b.s.enqueue([b.message('shared-a',{text:'Different account'}),b.message('other-account-only')]);
  await a.move(64000);await b.move(64000);
  assert.deepEqual(a.sent.filter(x=>x.url===primary).map(x=>x.data.message_id),['first','shared-a']);
  assert.deepEqual(a.sent.filter(x=>x.url===secondary).map(x=>x.data.message_id),['first']);
  assert.deepEqual(a.sent.at(-1).data.handoff_messages.map(x=>x.message_id),['shared-a','shared-b']);
  assert.deepEqual(b.sent.at(-1).data.handoff_messages.map(x=>x.message_id),['shared-a','other-account-only']);
  assert.equal(b.sent.at(-1).data.message,'Different account');
  await a.move(124000);
  assert.deepEqual(a.sent.filter(x=>x.url===secondary).map(x=>x.data.message_id),['first','shared-a']);
  assert.equal(a.sent.at(-1).data.handoff_wait_minutes,2);
 }finally{a.s.close();b.s.close();}
});

test('combined reminder keeps each message and its own translation in all formats',async()=>{
 let clock=baseline;
 const notices=[],translations={'Thanks, please send the quote':'好的，请发送报价','Please connect me with sales':'请帮我联系销售','We need 2MP and 4MP cameras':'我们需要 200 万和 400 万像素的摄像机'};
 const cfg={enabled:true,region:'eastasia',key:'fixture-key',enabledAt:baseline-1};
 const s=createReception({file:':memory:',now:()=>clock,
  getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[],getTranslation:()=>cfg,
  getNotification:()=>({enabled:true,url:primary,format:'json',handoffReminder:true,handoffMinutes:5}),
  translationFetchImpl:async(_url,opts)=>Response.json([{detectedLanguage:{language:'en'},translations:[{to:'zh-Hans',text:translations[JSON.parse(opts.body)[0].Text]}]}]),
  fetchImpl:async(_url,opts)=>{notices.push(JSON.parse(opts.body));return {ok:true};}
 });
 const msg=(id,text)=>({id,from:phone,name:'Fixture',text,timestamp:clock});
 try{
  s.enqueue([msg('initial','Please connect me with sales')]);for(let i=0;i<12;i++)await tick();
  s.pause(phone,true);clock+=1000;
  s.enqueue(Object.keys(translations).map((text,i)=>msg('part-'+i,text)));
  for(let i=0;i<12;i++)await tick();
  assert.equal(notices.length,1);
  clock+=300000;s.recover();
  for(let i=0;i<50&&notices.length<2;i++)await tick();
  assert.equal(notices.length,2);
  const data=notices[1];
  assert.equal(data.handoff_wait_minutes,5);
  assert.equal(data.translation,'好的，请发送报价');
  assert.deepEqual(data.handoff_messages.map(row=>[row.message_id,row.message,row.translation,row.translation_status]),
   Object.entries(translations).map(([original,translation],i)=>['part-'+i,original,translation,'translated']));
 }finally{s.close();}

 const source={id:'one',body:'Okay, understood',translation:'好的，明白了',translation_state:'translated',handoffMinutes:5,handoffCount:4,
  handoffRecords:[{id:'two',body:'Please connect me with sales',translation:'请帮我联系销售',translation_state:'translated'},
   {id:'three',body:'Another inquiry',translation_state:'pending'},{id:'four',body:'Next inquiry',translation_state:'failed'}]};
 for(const text of [payload(source,'dingtalk').text.content,payload(source,'feishu').content.text]){
  assert.match(text,/1．Okay, understood\n中文译文：好的，明白了\n2．Please connect me with sales\n中文译文：请帮我联系销售\n3．Another inquiry\n中文译文：正在处理，请在客户端查看\n4．Next inquiry\n中文译文：翻译失败，请查看原文$/);
  assert.equal((text.match(/好的，明白了/g)||[]).length,1);
 }
});
