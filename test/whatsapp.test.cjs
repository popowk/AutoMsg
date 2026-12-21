'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifySignature,extract,createReception}=require('../src/whatsapp.cjs');
test('validates raw Meta signature and extracts only configured number',()=>{
 const raw=Buffer.from('{}'),sig='sha256='+crypto.createHmac('sha256','secret').update(raw).digest('hex');
 assert.equal(verifySignature(raw,sig,'secret'),true);assert.equal(verifySignature(Buffer.from('x'),sig,'secret'),false);
 const payload={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'12345'},contacts:[{wa_id:'123456789',profile:{name:'Customer'}}],messages:[{id:'m1',from:'123456789',timestamp:'1800000000',type:'text',text:{body:'Price'}}]}}]}]};
 assert.equal(extract(payload,'12345')[0].name,'Customer');assert.equal(extract(payload,'99999').length,0);
});
test('deduplication, reply cooldown and manual pause',async()=>{
 const clock=1800000000000,calls=[];
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,version:'v25.0',phone:'12345',token:'test'}),getRules:()=>[{id:'r',intent:'price',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?'}],fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 const msg={id:'m1',from:'123456789',name:'Customer',text:'Price?',timestamp:clock};
 service.enqueue([msg,msg]);await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 service.enqueue([{...msg,id:'m2'}]);await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 service.pause(msg.from,true);service.enqueue([{...msg,id:'m3'}]);await new Promise(r=>setImmediate(r));
 assert.equal(service.summary().messages.find(x=>x.id==='m3').state,'paused');assert.equal(calls.length,1);service.close();
});

test('equal-timestamp messages preserve receipt order and welcome the first arrival',async()=>{
 const clock=1800000000000,phone='123456789',calls=[];
 const rules=[
  {id:'welcome',intent:'welcome',priority:1,mode:'welcome',keywords:[],reply:'Welcome'},
  {id:'fallback',intent:'fallback',priority:1,mode:'fallback',keywords:[],reply:'Follow-up'}
 ];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body).text.body);return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 try{
  const msg={from:phone,name:'Customer',text:'Hi',timestamp:clock};
  s.enqueue([{...msg,id:'z-first'},{...msg,id:'a-second'}]);
  for(let i=0;i<20&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.idle(),true);
  const byId=Object.fromEntries(s.summary().messages.map(m=>[m.id,m]));
  assert.equal(byId['z-first'].reply,'Welcome');
  assert.equal(byId['a-second'].reply,'Follow-up');
  assert.deepEqual(calls,['Welcome','Follow-up']);
  assert.deepEqual(s.conversation(phone).inbound.map(m=>m.id),['a-second','z-first']);
 }finally{s.close();}
});

test('queued opt-outs with Unicode whitespace block replies during reconnect',async()=>{
 const clock=1800000000000,phone='123456789',other='987654321',calls=[];
 let ready=false;
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>ready,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}};
 const rules=[{id:'r',intent:'default',priority:1,mode:'fallback',keywords:[],reply:'Hello'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>rules});
 try{
  const msg={name:'Customer',timestamp:clock};
  s.enqueue([{...msg,id:'m1',from:phone,text:'Hi'},{...msg,id:'m2',from:phone,text:'\u00a0\u3000StOp\ufeff'},{...msg,id:'m3',from:other,text:'Hi'}]);
  assert.throws(()=>s.pause(phone,false),/退订/);
  ready=true;s.recover();
  for(let i=0;i<20&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.idle(),true);
  assert.deepEqual(calls,[{to:other,text:'Hello'}]);
  assert.equal(s.conversation(phone).customer.opted_out,1);
  assert.equal(s.conversation(phone).inbound.find(m=>m.id==='m2').state,'opted_out');
 }finally{s.close();}
});

test('pending opt-out filter matches JavaScript trim semantics',()=>{
 const {DatabaseSync}=require('node:sqlite'),{pendingStop}=require('../src/sql.cjs');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE messages(phone TEXT,state TEXT,body TEXT)');
  const insert=db.prepare("INSERT INTO messages VALUES('123456789','pending',?)");
  const whitespace=[9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279];
  for(const c of whitespace){
   db.exec('DELETE FROM messages');const ch=String.fromCodePoint(c);insert.run(ch+'Unsubscribe'+ch);
   assert.equal(pendingStop(db,'123456789'),true,'U+'+c.toString(16));
  }
  db.exec('DELETE FROM messages');insert.run('\u200bSTOP');assert.equal(pendingStop(db,'123456789'),false);
  db.exec('DELETE FROM messages');insert.run('please stop');assert.equal(pendingStop(db,'123456789'),false);
 }finally{db.close();}
});

test('first-contact burst prioritizes an explicit follow-up while retaining separate message rows',async()=>{
 const clock=Date.now(),calls=[],rules=[{id:'p',intent:'询价',mode:'contains',keywords:['price'],priority:1,reply:'Quantity?'}];
 const service=createReception({file:':memory:',now:()=>clock,burstDelayMs:30,getSettings:()=>({enabled:true,version:'v25.0',phone:'12345',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 const msg={from:'123456789',name:'Customer',timestamp:clock};
 try{
  service.enqueue([{...msg,id:'a',text:'Hello'}]);
  assert.equal(calls.length,0);
  service.enqueue([{...msg,id:'b',text:'',attachment:{kind:'image',mime:'image/jpeg'}},{...msg,id:'c',text:'price please'}]);
  for(let i=0;i<100&&service.summary().messages.some(m=>m.state==='pending'||m.state==='sending');i++)await new Promise(r=>setTimeout(r,5));
  const rows=service.summary().messages;
  assert.equal(rows.length,3);
  assert.equal(rows.find(m=>m.id==='a').state,'grouped');
  assert.equal(rows.find(m=>m.id==='b').state,'grouped');
  assert.equal(rows.find(m=>m.id==='c').state,'sent');
  assert.equal(calls.length,1);
 }finally{service.close();}
});

test('history sync is idempotent and never triggers old automatic replies or webhook notifications',async()=>{
 const clock=1800000000000,phone='123456789',calls=[];let inbound=0;
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[{id:'r',intent:'price',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?'}],onInbound:n=>inbound+=n,fetchImpl:async()=>{calls.push(1);return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 try{const msg={id:'old',from:phone,name:'Customer',text:'Price?',timestamp:clock-1000,history:true};service.enqueue([msg,msg]);await new Promise(r=>setImmediate(r));assert.equal(service.conversation(phone).inbound.length,1);assert.equal(service.conversation(phone).inbound[0].state,'history');assert.equal(service.conversation(phone).inbound[0].unread,0);assert.equal(calls.length,0);assert.equal(inbound,0);
 service.enqueue([{...msg,id:'new',history:false,timestamp:clock}]);for(let i=0;i<20&&!service.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);assert.equal(inbound,1);
 }finally{service.close();}
});

test('external live messages pause reception, history does not, and remote echo is deduplicated',async()=>{
 const clock=1800000000000,phone='123456789',calls=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[{id:'r',intent:'price',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?'}],fetchImpl:async()=>{calls.push(1);return {ok:true,json:async()=>({messages:[{id:'auto-id'}]})};}});
 const msg={from:phone,name:'Customer',text:'Price?',timestamp:clock};
 try{s.enqueue([{...msg,id:'in'}]);for(let i=0;i<20&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 s.enqueue([{...msg,id:'auto-id',outgoing:true},{...msg,id:'old-device',outgoing:true,history:true}]);assert.equal(s.contactRow(phone).paused,0);assert.equal(s.conversation(phone).outgoing.length,1);
 const sent={...msg,id:'phone-send',text:'Manual reply',outgoing:true};s.enqueue([sent,sent]);assert.equal(s.contactRow(phone).paused,1);assert.equal(s.conversation(phone).outgoing.length,2);
 s.enqueue([{...msg,id:'after'}]);for(let i=0;i<20&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 }finally{s.close();}
});

test('linked-device media is available through the attachment endpoint without exposing download envelopes',async()=>{
 const clock=1800000000000,phone='123456789',asset={kind:'image',name:'phone.png',mime:'image/png',provider:'native',raw:'private-envelope',caption:'Photo'};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeDownload:async a=>{assert.equal(a.raw,'private-envelope');return {name:a.name,mime:a.mime,data:Buffer.from('photo')};}}),getRules:()=>[]});
 try{s.enqueue([{id:'phone-picture',from:phone,name:'Customer',text:'Photo',timestamp:clock,outgoing:true,attachment:asset}]);
 for(const compact of [false,true]){const row=s.conversation(phone,compact).outgoing[0];assert.equal(JSON.parse(row.attachment).name,'phone.png');assert.ok(!JSON.stringify(row).includes('private-envelope'));assert.equal((await s.downloadAttachment(row.id)).data.toString(),'photo');}
 }finally{s.close();}
});

test('offline desktop read survives restart and forwards only the matching inbound IDs when connected',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-read-queue-')),file=path.join(root,'chat.sqlite');
 const clock=1800000000000,phone='123456789',other='987654321',calls=[];let ready=false,fail=true,service;
 const options={file,now:()=>clock,getSettings:()=>({kind:'native',phone:'12345',enabled:false,nativeReady:()=>ready,nativeRead:async(p,ids)=>{calls.push([p,ids]);return !fail;}}),getRules:()=>[]};
 try{
  service=createReception(options);
  service.enqueue([{id:'a',from:phone,name:'Customer',text:'hello',timestamp:clock},{id:'b',from:other,name:'Other',text:'hello',timestamp:clock}]);
  assert.equal(service.markRead(phone,['a','b'],true),1);assert.equal(calls.length,0);
  service.close();service=createReception(options);ready=true;service.recover();
  for(let i=0;i<30&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,[[phone,['a']]]);fail=false;service.recover();
  for(let i=0;i<30&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,[[phone,['a']],[phone,['a']]]);service.recover();
  for(let i=0;i<30&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,2);
 }finally{service?.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('recent recovered human reply interrupts an existing flow but never overrides later explicit resume',async()=>{
 let clock=1800000000000;const phone='123456789',calls=[];
 const rule={id:'r',intent:'Purchase',priority:1,mode:'contains',keywords:['buy'],reply:'Hello',steps:[{field:'Product',question:'Which product?',type:'text'},{field:'Quantity',question:'How many?',type:'number'}],completion:'Thank you',handoff:true};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[rule],fetchImpl:async()=>{calls.push(1);return {ok:true,json:async()=>({messages:[{id:'auto-'+calls.length}]})};}});
 const tick=async()=>{for(let i=0;i<30&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 const msg={from:phone,name:'Customer',text:'buy',timestamp:clock};
 try{s.enqueue([{...msg,id:'in'}]);await tick();assert.equal(calls.length,1);assert.equal(s.contactRow(phone).paused,0);
 clock+=60000;s.enqueue([{...msg,id:'offline-human',outgoing:true,history:true,text:'Human reply',timestamp:clock-1000}]);assert.equal(s.contactRow(phone).paused,1);
 s.pause(phone,false);clock+=60000;s.enqueue([{...msg,id:'replayed-human',outgoing:true,history:true,text:'Old reply',timestamp:clock-61000}]);assert.equal(s.contactRow(phone).paused,0);
 s.enqueue([{...msg,id:'new-history-customer',from:'987654321',outgoing:true,history:true,text:'Old conversation',timestamp:clock}]);assert.equal(s.contactRow('987654321').paused,0);
 }finally{s.close();}
});

test('reconnect reception waits for recovered manual takeover before sending pending messages',async()=>{
 let clock=1800000000000,ready=false;const phone='123456789',calls=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeReceptionReady:()=>ready,nativeSend:async()=>{calls.push(1);return {ok:true,id:'auto'};}}),getRules:()=>[{id:'r',intent:'Purchase',priority:1,mode:'contains',keywords:['buy'],reply:'Which product?'}]});
 try{s.enqueue([{id:'pending',from:phone,name:'Customer',text:'buy',timestamp:clock}]);assert.equal(calls.length,0);
 clock+=1000;s.enqueue([{id:'offline-phone',from:phone,name:'Customer',text:'Human reply',timestamp:clock,outgoing:true,history:true}]);assert.equal(s.contactRow(phone).paused,1);
 ready=true;s.recover();for(let i=0;i<30&&!s.idle();i++)await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,0);assert.equal(s.conversation(phone).inbound[0].state,'paused');
 }finally{s.close();}
});

test('message replay fills missing content and device media without repeating automation or unread counts',()=>{
 const clock=1800000000000,phone='123456789',asset={kind:'image',name:'phone.png',mime:'image/png',provider:'native',raw:'private-envelope',caption:'Photo'};
 let inbound=0;const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],onInbound:n=>inbound+=n});
 const msg={id:'history-a',from:phone,name:'Customer',text:'',timestamp:clock,history:true};
 try{s.enqueue([msg]);s.enqueue([{...msg,text:'Photo',attachment:asset},{...msg,text:'Different caption',attachment:asset}]);
 const row=s.conversation(phone,true).inbound[0];assert.equal(row.body,'Photo');assert.equal(row.state,'history');assert.equal(row.unread,0);assert.equal(JSON.parse(row.attachment).name,'phone.png');
 const outgoing={...msg,id:'phone-a',outgoing:true,text:'From phone'};s.enqueue([outgoing]);s.enqueue([{...outgoing,attachment:asset}]);
 assert.equal(s.conversation(phone,true).outgoing.length,1);assert.equal(JSON.parse(s.conversation(phone,true).outgoing[0].attachment).name,'phone.png');
 assert.equal(inbound,0);
 }finally{s.close();}
});

test('history-first phone echo promotes once and pauses all exact known aliases, without undoing a later resume',async()=>{
 let clock=1800000000000;const phone='254712345678',lid='lid:123456789012345',other='254712345679',calls=[];let ready=false;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeReceptionReady:()=>ready,nativeSend:async()=>{calls.push(1);return {ok:true,id:'auto-'+calls.length};}}),getRules:()=>[{id:'r',intent:'Purchase',priority:1,mode:'contains',keywords:['buy'],reply:'Which product?'}]});
 try{
  s.enqueue([{id:'a',from:lid,phoneNumber:phone,name:'Customer',text:'buy',timestamp:clock,history:true},{id:'b',from:phone,name:'Customer',text:'buy',timestamp:clock,history:true},{id:'c',from:other,name:'Other',text:'buy',timestamp:clock,history:true}]);
  clock+=1000;const sent={id:'phone-history-first',from:phone,name:'Customer',text:'Human reply',timestamp:clock,outgoing:true,history:true};
  s.enqueue([sent]);assert.equal(s.contactRow(phone).paused,0);assert.equal(s.contactRow(lid).paused,0);
  s.enqueue([{...sent,history:false}]);assert.equal(s.contactRow(phone).paused,1);assert.equal(s.contactRow(lid).paused,1);assert.equal(s.contactRow(other).paused,0);assert.equal(s.conversation(phone).outgoing.length,1);assert.equal(s.conversation(phone).outgoing[0].state,'device_sent');
  clock+=1000;s.enqueue([{id:'pending-alias',from:lid,phoneNumber:phone,name:'Customer',text:'buy',timestamp:clock}]);ready=true;s.recover();for(let i=0;i<40&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(calls.length,0);assert.equal(s.conversation(lid).inbound[0].state,'paused');
  clock+=1000;s.pause(phone,false);s.pause(lid,false);s.enqueue([{...sent,history:false}]);assert.equal(s.contactRow(phone).paused,0);assert.equal(s.contactRow(lid).paused,0);
 }finally{s.close();}
});
test('delayed live device message still interrupts pending automation without replaying historic sends',async()=>{
 let clock=1800000000000;const phone='254712345678',calls=[];let ready=false;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:'12345',enabled:true,nativeReady:()=>true,nativeReceptionReady:()=>ready,nativeSend:async()=>{calls.push(1);return {ok:true,id:'auto'};}}),getRules:()=>[{id:'r',intent:'Purchase',priority:1,mode:'contains',keywords:['buy'],reply:'Which product?'}]});
 try{
  s.enqueue([{id:'pending',from:phone,name:'Customer',text:'buy',timestamp:clock}]);
  const sentAt=clock+1000;clock+=5*60000;s.enqueue([{id:'delayed-phone',from:phone,name:'Customer',text:'Manual response',timestamp:sentAt,outgoing:true}]);assert.equal(s.contactRow(phone).paused,1);
  ready=true;s.recover();for(let i=0;i<40&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(calls.length,0);
 }finally{s.close();}
});

test('device takeover reason and timestamp survive repeated history and clear on explicit resume',()=>{
 let clock=1800000000000;const phone='254712345678';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[]});
 try{
  const msg={id:'phone-takeover',from:phone,name:'Customer',text:'Manual',timestamp:clock,outgoing:true};
  s.enqueue([msg]);let c=s.conversation(phone,true).customer;assert.equal(c.paused,1);assert.equal(c.takeover_reason,'device');assert.equal(c.takeover_at,clock);
  clock+=1000;s.enqueue([{...msg,history:true}]);c=s.conversation(phone,true).customer;assert.equal(c.takeover_at,msg.timestamp);
  s.pause(phone,false);c=s.conversation(phone,true).customer;assert.equal(c.paused,0);assert.equal(c.takeover_reason,'');assert.equal(c.takeover_at,0);
  s.pause(phone,true);c=s.conversation(phone,true).customer;assert.equal(c.takeover_reason,'manual');assert.equal(c.takeover_at,clock);
 }finally{s.close();}
});

test('history echo using a verified alternate address upgrades the original device message once',()=>{
 let clock=1800000000000;const phone='254712345678',alias='lid:123456789012345',other='254712345679';
 const asset={kind:'image',name:'phone.png',mime:'image/png',provider:'native'};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[]});
 try{
  s.enqueue([{id:'alias-in',from:alias,phoneNumber:phone,name:'Customer',text:'Hello',timestamp:clock,history:true},{id:'phone-in',from:phone,name:'Customer',text:'Hello',timestamp:clock,history:true},{id:'other-in',from:other,name:'Other',text:'Hello',timestamp:clock,history:true}]);
  clock+=1000;const sent={id:'cross-address',from:phone,name:'Customer',text:'Human reply',timestamp:clock,outgoing:true,history:true};
  s.enqueue([sent]);assert.equal(s.contactRow(phone).paused,0);
  s.enqueue([{...sent,from:other,history:false,attachment:asset}]);assert.equal(s.contactRow(other).paused,0);assert.equal(s.conversation(phone).outgoing[0].state,'device_history');assert.equal(s.conversation(phone).outgoing[0].attachment,'');
  s.enqueue([{...sent,from:alias,history:false,attachment:asset}]);
  assert.equal(s.contactRow(phone).paused,1);assert.equal(s.contactRow(alias).paused,1);assert.equal(s.contactRow(other).paused,0);
  assert.equal(s.conversation(phone).outgoing.length,1);assert.equal(s.conversation(alias).outgoing.length,0);
  assert.equal(s.conversation(phone).outgoing[0].state,'device_sent');assert.equal(JSON.parse(s.conversation(phone).outgoing[0].attachment).name,'phone.png');
  clock+=1000;s.pause(phone,false);s.pause(alias,false);s.enqueue([{...sent,from:alias,history:false}]);assert.equal(s.contactRow(phone).paused,0);assert.equal(s.contactRow(alias).paused,0);
 }finally{s.close();}
});

test('new live LID outgoing event without a phone field uses the stored verified mapping',()=>{
 let clock=1800000000000;const phone='254712345678',alias='lid:123456789012345',other='254712345679';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[]});
 try{
  s.enqueue([{id:'known-alias',from:alias,phoneNumber:phone,name:'Customer',text:'Hello',timestamp:clock,history:true},{id:'known-phone',from:phone,name:'Customer',text:'Hello',timestamp:clock,history:true},{id:'unrelated-phone',from:other,name:'Other',text:'Hello',timestamp:clock,history:true}]);
  clock+=1000;s.enqueue([{id:'lid-outgoing-no-number',from:alias,name:'Customer',text:'Manual reply',timestamp:clock,outgoing:true}]);
  assert.equal(s.contactRow(alias).paused,1);assert.equal(s.contactRow(phone).paused,1);assert.equal(s.contactRow(other).paused,0);
  assert.equal(s.conversation(alias).outgoing.length,1);assert.equal(s.conversation(phone).outgoing.length,0);
  assert.equal(s.conversation(phone).customer.takeover_reason,'device');
 }finally{s.close();}
});

test('password recovery matches Support but a competing device reply safely suppresses automatic sending',async()=>{
 let clock=1800000000000,ready=false;const phone='233555000001',calls=[];
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>ready,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}};
 const support='Please contact our technical support team on WhatsApp.';
 const rules=[{id:'support',intent:'Support',priority:10,mode:'contains',keywords:['support','password','reset'],reply:support}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>rules});
 const request='Dear technical support, I forgot my XVR password. Please help.';
 try{
  s.enqueue([{id:'support-in',from:phone,name:'Customer',text:request,timestamp:clock}]);
  clock+=4000;s.enqueue([{id:'away-other-device',from:phone,name:'Customer',text:"I'm not available at the moment.",timestamp:clock,outgoing:true}]);
  ready=true;s.recover();
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  const m=s.conversation(phone).inbound.find(x=>x.id==='support-in');
  assert.equal(m.intent,'Support');assert.equal(m.state,'paused');assert.equal(m.reply,'');assert.match(m.error,/其他设备/);assert.equal(JSON.parse(m.decision_trace).intent,'Support');
  assert.equal(calls.length,0);
  s.pause(phone,false);clock+=1000;
  s.enqueue([{id:'support-next',from:phone,name:'Customer',text:request,timestamp:clock}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,[support]);
 }finally{s.close();}
});


test('cloud intent never overrides local purchases or manual takeover and safely hands off technical inquiries',async()=>{
 const {SAMPLES}=require('../src/cloud-intent.cjs'),clock=1800000000000,requests=[],sent=[];
 const sampleClass=new Map(Object.entries(SAMPLES).flatMap(([,samples],i)=>samples.map(t=>[t,i])));
 const unit=i=>Array.from({length:1024},(_,j)=>i===j?1:0);
 const settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(to,text)=>{sent.push({to,text});return {ok:true,id:'out'+sent.length};}};
 const config={enabled:true,key:'test'},rules=[{id:'p',intent:'Purchase',priority:10,mode:'contains',keywords:['buy'],reply:'Which product?'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>rules,getIntentRecognition:()=>config,intentFetchImpl:async(url,opts)=>{
  const {input}=JSON.parse(opts.body);requests.push(input);
  return new Response(JSON.stringify({data:input.map((text,index)=>({index,embedding:unit(sampleClass.get(text)??3)}))}));
 }});
 const push=async(id,from,text)=>{s.enqueue([{id,from,name:'Customer',text,timestamp:clock}]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  await push('known','254712345678','buy cameras');assert.equal(requests.length,0);assert.equal(sent[0].text,'Which product?');
  await push('ambiguous','254712345679','Could you clarify something for me');assert.ok(requests.length>0);assert.equal(s.contactRow('254712345679').paused,1);assert.match(sent[1].text,/check the details/);
  const count=requests.length;await push('paused','254712345679','Another question please');assert.equal(requests.length,count);assert.equal(sent.length,2);
 }finally{s.close();}
});

test('a paused support follow-up keeps handoff and records a localized draft without sending',async()=>{
 const clock=1800000000000,phone='123456789',calls=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,version:'v25.0',phone:'12345',token:'test'}),getRules:()=>[{id:'support',intent:'Support',priority:1,mode:'contains',keywords:['warranty'],reply:'Please contact technical support.'}],fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 try{
  const send=async(id,text)=>{s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock}]);for(let i=0;i<20&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(s.idle());};
  await send('m1','Need help with warranty');assert.equal(calls.length,1);assert.equal(s.conversation(phone).customer.intent,'Support');
  s.pause(phone,true);
  await send('m2','He is not answering me');
  await send('m3','তিনি আমাকে উত্তর দিচ্ছেন না।');
  for(const [id,lang] of [['m2','en'],['m3','bn']]){
   const row=s.conversation(phone).inbound.find(m=>m.id===id),decision=JSON.parse(row.decision_trace);
   assert.equal(row.state,'paused');assert.equal(row.reply,'');
   assert.equal(decision.kind,'support_no_reply');assert.equal(decision.language,lang);assert.ok(row.support_suggested_reply);assert.equal(decision.suggestedReply,undefined);
  }
  assert.equal(s.conversation(phone,true).inbound.find(m=>m.id==='m2').support_suggested_reply,
   'Due to the time difference, he may not be able to respond to you immediately; please feel free to leave a message on his WhatsApp, and he will get back to you once he is back online.');
  s.classifyCustomer(phone,'Purchase',true);
  await send('m4','He is not answering me');
  assert.equal(s.conversation(phone,true).inbound.find(m=>m.id==='m4').support_suggested_reply,undefined);
  s.classifyCustomer(phone,'Support',true);
  const legacy=s.conversation(phone,true).inbound.find(m=>m.id==='m4');
  assert.match(legacy.support_suggested_reply,/Due to the time difference/);
  assert.notEqual(JSON.parse(legacy.decision_trace).kind,'support_no_reply');
  assert.equal(calls.length,1);assert.equal(s.conversation(phone).customer.paused,1);
 }finally{s.close();}
});

test('a configured Support follow-up sends once even under manual takeover without releasing it',async()=>{
 let clock=1800000000000;const phone='123456789',calls=[];
 const rules=[{id:'support',intent:'Support',priority:1,mode:'contains',receptionMode:'quick',handoff:true,keywords:['warranty'],reply:'Please contact technical support.',locales:{bn:{supportFollowupReply:'বাংলা সহায়তা বার্তা'}}}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,version:'v25.0',phone:'12345',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body).text.body);return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 try{
  const send=async(id,text)=>{clock+=1000;s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock}]);for(let i=0;i<30&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(s.idle());return s.conversation(phone).inbound.find(m=>m.id===id);};
  await send('m1','Need help with warranty');
  s.pause(phone,true);
  assert.equal((await send('m2','তিনি আমাকে উত্তর দিচ্ছেন না।')).state,'sent');
  assert.equal((await send('m3','He is not answering me')).state,'cooldown');
  assert.equal((await send('m4','Can you send an admin password?')).state,'paused');
  assert.deepEqual(calls,['Please contact technical support.','বাংলা সহায়তা বার্তা']);
  assert.equal(s.conversation(phone).customer.paused,1);
  clock+=86400001;
  rules[0].supportFollowupEnabled=false;
  assert.equal((await send('m5','He is not answering me')).state,'paused');
  assert.equal(calls.length,2);
 }finally{s.close();}
});

test('next-day password complaint sends the time-zone follow-up once without releasing handoff',async()=>{
 let clock=1800000000000;const phone='123456789',calls=[];
 const rules=[{id:'support',intent:'Support',priority:10,mode:'contains',receptionMode:'quick',handoff:true,keywords:['password'],reply:'Technical support number'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,version:'v25.0',phone:'12345',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body).text.body);return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 const send=async(id,text)=>{s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock}]);for(let i=0;i<60&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(s.idle());return s.conversation(phone).inbound.find(m=>m.id===id);};
 try{
  await send('first','Hello, I have forgotten my recorder password. Can you help?');
  clock+=18*3600000;
  const next=await send('second',"Yesterday I asked for help resetting a password on our demo recorder. You shared the technician's number, but he didn't respond to me. Could someone please help us change the password?");
  assert.equal(next.state,'sent');assert.equal(JSON.parse(next.decision_trace).kind,'support_no_reply');
  assert.match(calls[1],/Due to the time difference/);assert.equal(s.conversation(phone).customer.paused,1);
  clock+=60000;assert.equal((await send('again','He is not answering me')).state,'cooldown');assert.equal(calls.length,2);
 }finally{s.close();}
});
