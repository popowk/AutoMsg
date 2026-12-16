'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs'),{validateFlow,start,advance}=require('../src/flows.cjs'),{periods}=require('../src/workbench.cjs');
test('branch forward or end; reject backward',()=>{
 const raw={id:'r',intent:'buy',reply:'',steps:[{field:'type',question:'Type?',type:'choice',choices:['A','B'],branches:[{answer:'B',target:'@end'}]},{field:'amount',question:'Amount?',type:'number'}],completion:'Done'};
 const r={...raw,...validateFlow(raw)},state=start(r,1000,'12345').state;
 assert.equal(advance(r,state,'2',2000).done,true);assert.equal(advance(r,state,'1',2000).state.index,1);
 assert.throws(()=>validateFlow({...raw,steps:[{...raw.steps[0],branches:[{answer:'B',target:'type'}]},raw.steps[1]]}));
});
test('manual reply requires pause and deduplicates; stats and customer search',async()=>{
 const clock=1800000000000,calls=[],phone='123456789',id='0123456789abcdef';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async(url,opt)=>{calls.push(opt);return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 s.enqueue([{id:'m1',from:phone,name:'Customer',text:'Hi',timestamp:clock}]);
 await assert.rejects(s.manualReply(phone,'Hello',id),/人工接管/);s.pause(phone,true);
 assert.equal((await s.manualReply(phone,'Hello',id)).state,'sent');assert.equal((await s.manualReply(phone,'Hello',id)).state,'sent');assert.equal(calls.length,1);
 assert.equal(s.conversation(phone).outgoing.length,1);assert.equal(s.search('Customer').length,1);assert.equal(s.stats().all.manual,1);assert.equal(s.stats().all.messages,1);assert.equal(periods(clock).lastWeek[1],periods(clock).week[0]);s.close();
});

test('statistics preserve all six period results using two indexed UNION queries',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs'),clock=1800000000000;
 const raw=new DatabaseSync(':memory:'),prepared=[];let aggregateReads=0,time=clock;
 raw.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0)');
 const db=new Proxy(raw,{get(target,key){if(key==='prepare')return sql=>{const aggregate=/FROM messages WHERE received>=\?/.test(sql)||/FROM outgoing WHERE created>=\?/.test(sql);const stmt=target.prepare(sql);if(!aggregate)return stmt;prepared.push(sql);return new Proxy(stmt,{get(s,k){const v=Reflect.get(s,k,s);if(k==='all')return (...args)=>{aggregateReads++;return v.apply(s,args);};return typeof v==='function'?v.bind(s):v;}});};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
 const wb=createWorkbench(db,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>time,media:{get:()=>null}});
 try{
  const ranges=periods(clock),insert=raw.prepare('INSERT INTO messages(id,phone,received,state) VALUES(?,?,?,?)');
  const samples=[
   ['a','111',ranges.lastMonth[0]+100,'sent'],['b','111',ranges.lastWeek[0]+100,'failed'],
   ['c','222',ranges.week[0]+100,'interrupted'],['d','222',ranges.today[0]+100,'sent'],
   ['e','333',clock,'uncertain'],['f','333',clock+1,'sent']
  ];
  for(const row of samples)insert.run(...row);
  const put=raw.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?,'sent')");
  put.run('o1','111','reply',ranges.lastWeek[0]+100);put.run('o2','222','reply',clock);
  const expected={};
  for(const [key,[from,to]] of Object.entries(ranges)){
   const m=raw.prepare("SELECT COUNT(*) messages,COUNT(DISTINCT phone) customers,COUNT(DISTINCT CASE WHEN CASE WHEN json_valid(referral) THEN json_extract(referral,'$.type')='ad' ELSE 0 END THEN phone END) adCustomers,COALESCE(SUM(state='sent'),0) automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) errors FROM messages WHERE received>=? AND received<?").get(from,to);
   const o=raw.prepare("SELECT COUNT(*) total FROM outgoing WHERE created>=? AND created<? AND state='sent'").get(from,to);
   expected[key]={...m,manual:o.total};
  }
  prepared.length=0;const actual=Object.fromEntries(Object.entries(wb.stats()).map(([key,row])=>[key,{...row}]));assert.deepEqual(actual,expected);assert.equal(prepared.length,2); // One indexed UNION query per table.
  assert.equal(aggregateReads,2);
  const cached=wb.stats();cached.all.messages=999;assert.equal(wb.stats().all.messages,expected.all.messages);assert.equal(aggregateReads,2);
  time=clock+1;assert.equal(wb.stats().all.messages,expected.all.messages+1);assert.equal(aggregateReads,4);
  insert.run('g','333',clock+1,'sent');assert.equal(wb.stats().all.messages,expected.all.messages+2);assert.equal(aggregateReads,6);
  time=clock;assert.equal(wb.stats().all.messages,expected.all.messages);assert.equal(aggregateReads,8);
  time=ranges.today[0]+86400000;assert.equal(wb.stats().today.messages,0);assert.equal(aggregateReads,10);
 }finally{raw.close();}
});

test('bulk mark-read changes only selected messages and is idempotent',()=>{
 const {createReception}=require('../src/whatsapp.cjs'),clock=1800000000000,phone='123456789',other='987654321';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  const messages=[...Array.from({length:250},(_,i)=>({id:'m'+i,from:phone,name:'A',text:'hello',timestamp:clock+i})),{id:'other',from:other,name:'B',text:'hello',timestamp:clock}];
  s.enqueue(messages);assert.equal(s.unreadCount().messages,251);
  const ids=Array.from({length:200},(_,i)=>'m'+i);
  assert.equal(s.markRead(phone,ids),200);assert.equal(s.unreadCount().messages,51);
  assert.equal(s.markRead(phone,ids),0);assert.equal(s.markRead(phone,['m200','m200']),1);
  assert.equal(s.markRead(other,['m0']),0);assert.equal(s.markRead(other,['other']),1);
  assert.equal(s.markRead(phone,[]),0);assert.equal(s.unreadCount().messages,49);
 }finally{s.close();}
});

test('inbox cache invalidates after writes, isolates callers and supports literal plus searches',()=>{
 const {createReception}=require('../src/whatsapp.cjs'),clock=1800000000000;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 const m=(id,from,name)=>({id,from,name,text:'hello',timestamp:clock});
 try{
  s.enqueue([m('m1','60123456789','Dealer'),m('m2','919876543210','Retail +')]);
  assert.deepEqual(s.search('+').map(x=>x.name),['Retail +']);assert.equal(s.search(' +60123456789 ').length,1);
  const first=s.search('Dealer');assert.equal(first.length,1);first[0].name='mutated';
  assert.equal(s.search('Dealer')[0].name,'Dealer');
  s.enqueue([m('m3','60123456789','Dealer')]);assert.equal(s.search('Dealer')[0].unread,2);
  s.markRead('60123456789',['m1','m3']);assert.equal(s.search('Dealer')[0].unread,0);
  assert.equal(s.search('Dealer','','',1,true).length,0);
  s.profile('60123456789',{tags:['VIP'],owner:'Sales',note:'',stage:'following'});
  assert.equal(s.search('VIP','following').length,1);assert.equal(s.search('VIP','won').length,0);
 }finally{s.close();}
});

test('compact conversation cache avoids repeat SQL reads and invalidates after writes',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs'),clock=1800000000000;
 const raw=new DatabaseSync(':memory:');let reads=0,compactBytes=0;
 raw.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',paused INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0,attachment TEXT NOT NULL DEFAULT '')");
 raw.exec("CREATE TABLE leads(phone TEXT PRIMARY KEY,level TEXT NOT NULL DEFAULT 'normal',fields TEXT NOT NULL DEFAULT '[]',completed INTEGER NOT NULL DEFAULT 0)");
 const db=new Proxy(raw,{get(target,key){if(key==='prepare')return sql=>{const stmt=target.prepare(sql);if(!/SELECT c\.\*,COALESCE\(p\.tags|SELECT rowid AS seq,.* FROM messages WHERE phone=|FROM outgoing WHERE phone=/.test(sql))return stmt;return new Proxy(stmt,{get(s,k){const v=Reflect.get(s,k,s);if(k==='all'||k==='get')return (...args)=>{reads++;const result=v.apply(s,args);if(sql.includes('AS attachment FROM messages')&&Array.isArray(result))compactBytes=result.reduce((sum,row)=>sum+Buffer.byteLength(row.attachment||''),0);return result;};return typeof v==='function'?v.bind(s):v;}});};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
 const wb=createWorkbench(db,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>clock,media:{get:()=>null}});
 try{
  const add=raw.prepare('INSERT INTO contacts(phone,name,updated) VALUES(?,?,?)'),msg=raw.prepare("INSERT INTO messages(id,phone,name,body,received,state,attachment) VALUES(?,?,?,?,?,'sent',?)");
  add.run('12345','A',clock);add.run('67890','B',clock);
  const envelope=JSON.stringify({name:'file.pdf',caption:'caption',privateLocator:'secret',raw:'x'.repeat(250000)});
  msg.run('m1','12345','A','hello',clock,envelope);
  raw.prepare("INSERT INTO leads(phone,level,fields,completed) VALUES(?,?,?,?)").run('12345','high','[{\"field\":\"Product\",\"value\":\"5 MP\"}]',1);
  const first=wb.conversation('12345',true);assert.equal(reads,3);assert.equal(first.customer.level,'high');assert.equal(first.customer.completed,1);assert.deepEqual(JSON.parse(first.customer.fields),[{field:'Product',value:'5 MP'}]);assert.deepEqual(JSON.parse(first.inbound[0].attachment),{name:'file.pdf',caption:'caption'});assert.ok(compactBytes>0&&compactBytes<300,'compact SQL returned only metadata');
  first.inbound[0].body='mutated';assert.equal(wb.conversation('12345',true).inbound[0].body,'hello');assert.equal(reads,3);
  assert.equal(JSON.parse(wb.conversation('12345').inbound[0].attachment).privateLocator,'secret');assert.equal(reads,6);
  wb.markRead('12345',['m1']); // No change if already read.
  raw.prepare('UPDATE messages SET unread=1 WHERE id=?').run('m1');
  assert.equal(wb.conversation('12345',true).inbound[0].unread,1);assert.equal(reads,9);
  assert.equal(wb.conversation('67890',true).customer.name,'B');assert.equal(reads,12);
  assert.equal(wb.conversation('12345',true).customer.name,'A');assert.equal(reads,15);
  const insert=raw.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?,'sent')");
  insert.run('old','12345','first',clock);insert.run('new','12345','second',clock);
  assert.deepEqual(wb.conversation('12345',true).outgoing.map(row=>row.id),['new','old']);assert.equal(reads,18);
  raw.exec('BEGIN');raw.prepare("UPDATE contacts SET name='temporary' WHERE phone='12345'").run();assert.equal(wb.conversation('12345',true).customer.name,'temporary');raw.exec('ROLLBACK');
  assert.equal(wb.conversation('12345',true).customer.name,'A');
 }finally{raw.close();}
});

test('direct manual send takes over atomically and duplicate recovery never pauses a resumed customer',async()=>{
 const clock=1800000000000,phone='123456789',calls=[],id='1234567890abcdef',rules=[{id:'r',intent:'Purchase',mode:'contains',keywords:['buy'],priority:1,reply:'Which model?'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 try{
  s.enqueue([{id:'m1',from:phone,name:'Customer',text:'hello',timestamp:clock}]);
  for(let i=0;i<40&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  await assert.rejects(s.manualReply(phone,'Hello',id,'missing',true),/素材不存在/);
  assert.equal(s.conversation(phone).customer.paused,0);
  const sent=await s.manualReply(phone,'Hello',id,'',true);assert.equal(sent.state,'sent');
  assert.equal(s.conversation(phone).customer.paused,1);
  const before=calls.length;s.enqueue([{id:'m2',from:phone,name:'Customer',text:'buy',timestamp:clock}]);
  for(let i=0;i<40&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,before);assert.equal(s.conversation(phone).inbound.find(x=>x.id==='m2').state,'paused');
  s.pause(phone,false);
  assert.equal((await s.manualReply(phone,'Hello',id,'',true)).state,'sent');
  assert.equal(s.conversation(phone).customer.paused,0);assert.equal(calls.length,before);
 }finally{s.close();}
});

test('compact SQL preserves bounded media metadata, recognition, call kinds and full download envelopes',async()=>{
 const clock=1800000000000,phone='123456789';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  const input=[
   {id:'image',attachment:{kind:'image',name:'a.jpg',caption:'caption',raw:'x'.repeat(250000),vision:{category:'product',status:'ok',model:'model',description:'d'.repeat(1000),private:'secret'}}},
   {id:'voice',attachment:{mime:'audio/ogg',name:'voice.ogg',raw:'secret'}},
   {id:'call',attachment:{kind:'video_call',name:'Video call'}},
   {id:'invalid-fields',attachment:{kind:'video',name:{bad:'name'},caption:123,raw:'secret'}}
  ];
  s.enqueue(input.map(m=>({...m,from:phone,name:'Customer',text:'',timestamp:clock})));
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  const compact=Object.fromEntries(s.conversation(phone,true).inbound.map(m=>[m.id,JSON.parse(m.attachment)]));
  assert.deepEqual(compact.image,{name:'a.jpg',caption:'caption',vision:{category:'product',status:'ok',model:'model',description:'d'.repeat(400)},kind:'image'});
  assert.deepEqual(compact.voice,{name:'voice.ogg',caption:'',kind:'audio'});
  assert.equal(compact.call.kind,'video_call');
  assert.deepEqual(compact['invalid-fields'],{name:'attachment',caption:'',kind:'video'});
  const full=s.conversation(phone).inbound.find(m=>m.id==='image');assert.equal(JSON.parse(full.attachment).raw.length,250000);
 }finally{s.close();}
});

test('statistics cache observes external commits and never retains rolled-back results',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-stats-cache-')),file=path.join(root,'test.sqlite'),clock=1800000000000;
 const db=new DatabaseSync(file),other=new DatabaseSync(file);
 try{
  db.exec("CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0); CREATE INDEX by_received ON messages(received)");
  const wb=createWorkbench(db,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>clock,media:{get:()=>null}});
  assert.equal(wb.stats().all.messages,0);
  other.prepare("INSERT INTO messages(id,phone,received,state) VALUES('ext','12345',?,'sent')").run(clock);
  assert.equal(wb.stats().all.messages,1);
  db.exec('BEGIN');db.prepare("INSERT INTO messages(id,phone,received,state) VALUES('trial','12345',?,'failed')").run(clock);
  assert.equal(wb.stats().all.messages,2);db.exec('ROLLBACK');assert.equal(wb.stats().all.messages,1);
 }finally{other.close();db.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('customer category filtering and note-only editing preserve legacy metadata',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT,intent TEXT,updated INTEGER);CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT,received INTEGER,state TEXT);CREATE TABLE leads(phone TEXT PRIMARY KEY,level TEXT,fields TEXT,completed INTEGER);INSERT INTO contacts VALUES('12345','A','Purchase',1),('67890','B','Support',2),('54321','C','',3)");
  const wb=createWorkbench(db,{getSettings:()=>null,now:()=>1,media:{}});
  assert.deepEqual(wb.search('','','',1,false,'Support').map(x=>x.phone),['67890']);
  assert.deepEqual(wb.search('','','',1,false,'__unclassified__').map(x=>x.phone),['54321']);
  assert.equal(wb.categories().length,3);assert.equal(wb.contactRow('12345').intent,'Purchase');
  wb.profile('12345',{tags:['VIP'],owner:'Sales',stage:'won',note:'old'});wb.profile('12345',{note:'new'});
  const row=wb.contactRow('12345');assert.equal(row.owner,'Sales');assert.equal(row.stage,'won');assert.equal(row.note,'new');assert.deepEqual(JSON.parse(row.tags),['VIP']);
 }finally{db.close();}
});

test('manual statistics include deduplicated linked-device sends and their original history dates',()=>{
 const clock=1800000000000,phone='123456789',s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{const msg={from:phone,name:'Customer',text:'Manual reply',timestamp:clock,outgoing:true};
 s.enqueue([{...msg,id:'device-a'},{...msg,id:'device-a'},{...msg,id:'device-b',timestamp:clock-86400000,history:true}]);
 assert.equal(s.stats().all.manual,2);assert.equal(s.stats().today.manual,1);
 assert.equal(s.conversation(phone).outgoing.length,2);
 }finally{s.close();}
});

test('linked-device manual follow-up allows old conversations but retains opt-out and API service windows',async()=>{
 let clock=1800000000000,kind='native',calls=0;
 const phone='123456789',s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind,enabled:false,phone:'12345',version:'v25.0',token:'test',nativeReady:()=>true,nativeSend:async()=>({ok:true,id:'native-'+(++calls)})}),getRules:()=>[],fetchImpl:async()=>{throw Error('unexpected API send');}});
 try{
  s.enqueue([{id:'old-in',from:phone,name:'Customer',text:'Hello',timestamp:clock}]);
  for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  clock+=3*86400000;
  assert.equal(s.conversation(phone).manualWindowRequired,false);
  const first=await s.manualReply(phone,'Following up','0123456789abcdef','',true);assert.equal(first.state,'sent');assert.equal(calls,1);
  const doc=s.media.add('Catalogue.pdf','application/pdf',Buffer.from('%PDF-1.4'));
  const second=await s.manualReply(phone,'', '0123456789abcde1',doc.id,true);assert.equal(second.state,'sent');assert.equal(calls,2);
  for(const apiKind of ['cloud','gateway']){
   kind=apiKind;assert.equal(s.conversation(phone).manualWindowRequired,true);
   await assert.rejects(s.manualReply(phone,'Follow up','0123456789abcde2','',true),/24 小时/);
  }
  kind='native';s.enqueue([{id:'stop-in',from:phone,name:'Customer',text:'STOP',timestamp:clock}]);
  for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  await assert.rejects(s.manualReply(phone,'Follow up','0123456789abcde3','',true),/已退订/);
  assert.equal(calls,2);
 }finally{s.close();}
});

test('bounded history expansion includes older inbound and device records without exposing media envelopes',()=>{
 const clock=1800000000000,phone='254712345678',other='254712345679';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[]});
 try{
  const items=Array.from({length:405},(_,i)=>({id:'history-'+i,from:phone,name:'Customer',text:'Message '+i,timestamp:clock-100000+i,history:true}));
  s.enqueue(items);s.enqueue([{id:'other-history',from:other,name:'Other',text:'Private',timestamp:clock,history:true}]);
  s.enqueue([{id:'device-doc',from:phone,name:'Customer',text:'Document',timestamp:clock-200000,history:true,outgoing:true,attachment:{kind:'document',name:'a.pdf',mime:'application/pdf',raw:'secret-envelope'}}]);
  const recent=s.conversation(phone,true);assert.equal(recent.inbound.length,200);assert.equal(recent.moreHistory,true);
  const expanded=s.conversation(phone,true,[],400);assert.equal(expanded.inbound.length,400);assert.equal(expanded.moreHistory,true);
  const all=s.conversation(phone,true,[],600);assert.equal(all.inbound.length,405);assert.equal(all.moreHistory,false);assert.equal(all.inbound.at(-1).id,'history-0');assert.equal(all.outgoing.length,1);assert.ok(!JSON.stringify(all).includes('secret-envelope'));assert.ok(!JSON.stringify(all).includes('other-history'));
  assert.equal(s.conversation(phone,true,[],999999).historyLimit,1000);assert.equal(s.conversation(phone,true,[],'bad').historyLimit,200);assert.equal(s.conversation(phone,true).inbound.length,200);
 }finally{s.close();}
});


test('customer manual category stays locked without changing reception and receipt state is monotonic and scoped',async()=>{
 const clock=1800000000000,phone='123456789',other='987654321',settings={kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async()=>({ok:true,id:'out'})};
 const rules=[{id:'p',intent:'Purchase',priority:10,mode:'contains',keywords:['buy'],reply:'Which product?'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getRules:()=>rules});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 const push=(id,from,text)=>s.enqueue([{id,from,name:'Customer',text,timestamp:clock}]);
 try{push('one',phone,'hello');await settle();s.classifyCustomer(phone,'Support',true);push('two',phone,'buy cameras');await settle();
 assert.equal(s.contactRow(phone).intent,'Support');assert.equal(s.contactRow(phone).intent_manual,1);assert.equal(s.contactRow(phone).paused,0);assert.equal(s.search('','','',1,false,'Support').length,1);
 assert.equal(s.recordReceipt(phone,'out',2),true);assert.equal(s.recordReceipt(phone,'out',1),false);assert.equal(s.recordReceipt(other,'out',2),false);
 assert.equal(s.conversation(phone,true).inbound.find(m=>m.id==='two').receipt_level,2);
 push('device',phone,'phone reply');await settle();s.enqueue([{id:'mobile-out',from:phone,name:'Customer',text:'Sent on phone',timestamp:clock,outgoing:true}]);s.recordReceipt(phone,'mobile-out',2);assert.equal(s.conversation(phone,true).outgoing.find(m=>m.remote_id==='mobile-out').receipt_level,2);
 s.classifyCustomer(phone,'',false);assert.equal(s.contactRow(phone).intent_manual,0);assert.equal(s.contactRow(phone).intent,'Support');
 }finally{s.close();}
});


test('receipt address aliases use verified phone mappings and never cross unrelated contacts',async()=>{
 const clock=1800000000000,phone='123456789',alias='lid:555555555',other='987654321';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  s.enqueue([{id:'phone-in',from:phone,name:'A',text:'Hi',timestamp:clock,history:true},{id:'alias-in',from:alias,phoneNumber:phone,name:'A',text:'Hi',timestamp:clock,history:true},{id:'other-in',from:other,name:'B',text:'Hi',timestamp:clock,history:true},{id:'out-alias',from:alias,name:'A',text:'reply',timestamp:clock,outgoing:true,history:true}]);
  assert.equal(s.recordReceipt(phone,'out-alias',2),true);
  assert.equal(s.conversation(alias,true).outgoing.find(m=>m.remote_id==='out-alias').receipt_level,2);
  assert.equal(s.recordReceipt(other,'out-alias',2),true);
  assert.equal(s.conversation(other,true).outgoing.length,0);
  assert.equal(s.conversation(alias,true).outgoing.find(m=>m.remote_id==='out-alias').receipt_level,2);
  assert.equal(s.recordReceipt(alias,'out-alias',1),false);
 }finally{s.close();}
});


test('inbox pagination uses a lookahead row, preserves the legacy fifty-row search and pages recent previews independently',()=>{
 const clock=1800000000000,s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345'}),getRules:()=>[]});
 try{
  const rows=Array.from({length:60},(_,i)=>({id:'page-message-'+i,from:'880170000'+String(i).padStart(4,'0'),name:'Page customer '+i,text:'Message '+i,timestamp:clock-i,history:true}));
  s.enqueue(rows.slice(0,50));assert.equal(s.search('Page customer','','',1,false,'',true).length,50);
  s.enqueue(rows.slice(50));
  const a=s.search('Page customer','','',1,false,'',true),b=s.search('Page customer','','',2,false,'',true);
  assert.equal(a.length,51);assert.equal(b.length,10);assert.equal(s.search('Page customer').length,50);
  assert.equal(a[50].phone,b[0].phone);assert.equal(s.search('Page customer','','',3,false,'',true).length,0);
  const recent1=s.recentPreviews(1),recent2=s.recentPreviews(2);
  assert.equal(recent1.length,31);assert.equal(recent2.length,30);assert.equal(recent1[30].id,recent2[0].id);
  assert.equal(s.recentPreviews(3).length,0);assert.equal(s.recentPreviews().length,60);
  assert.equal(new Set([...recent1.slice(0,30),...recent2].map(r=>r.id)).size,60);
  assert.equal(s.recentPreviews(1)[0].id,'page-message-0');
 }finally{s.close();}
});

test('timeline cursor pages more than one thousand mixed records without gaps or duplicates, and searches the selected customer only',()=>{
 const clock=1800000000000,phone='254712345678',other='254712345679';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:false}),getRules:()=>[]});
 try{
  const rows=Array.from({length:1105},(_,i)=>({id:'cursor-'+i,from:phone,name:'Customer',text:i===3?'needle ABC':'Message '+i,timestamp:clock-100000+Math.floor(i/5),history:true}));
  for(let i=0;i<rows.length;i+=200)s.enqueue(rows.slice(i,i+200));
  s.enqueue([{id:'out-cursor',from:phone,name:'Customer',text:'needle device',timestamp:clock-100000+200,history:true,outgoing:true},{id:'outside',from:other,name:'Other',text:'needle ABC',timestamp:clock,history:true}]);
  let cursor='',pages=0;const seen=new Set();
  do{
   const page=s.conversation(phone,true,[],200,{cursor,q:''});assert.ok(page.inbound.length+page.outgoing.length<=200);
   for(const row of [...page.inbound,...page.outgoing]){assert.ok(!seen.has(row.id),row.id);seen.add(row.id);}
   cursor=page.nextCursor;assert.equal(page.moreHistory,!!cursor);assert.ok(++pages<=6);
  }while(cursor);
  assert.equal(seen.size,1106);assert.ok(seen.has('cursor-0'));assert.ok(!seen.has('outside'));
  const found=s.conversation(phone,true,[],200,{cursor:'',q:'NEEDLE'});assert.deepEqual(found.inbound.map(x=>x.id),['cursor-3']);assert.equal(found.outgoing.length,1);assert.equal(found.nextCursor,'');
  assert.throws(()=>s.conversation(phone,true,[],200,{cursor:'invalid!',q:''}),/游标无效/);
 }finally{s.close();}
});

test('first quick sales burst combines compatible details once and preserves original messages',async()=>{
 const clock=1800000000000,phone='123456789',calls=[];
 const rules=[{id:'r',intent:'Purchase',mode:'contains',keywords:['buy','price'],priority:1,reply:'Sales will contact you',receptionMode:'quick',handoff:true}];
 const s=createReception({file:':memory:',now:()=>clock,burstDelayMs:10,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};}});
 try{
  s.enqueue([{id:'first-quick',from:phone,name:'Customer',text:'I want to buy',timestamp:clock},{id:'detail-quick',from:phone,name:'Customer',text:'50 PoE cameras',timestamp:clock}]);
  for(let i=0;i<100;i++){if(s.conversation(phone).inbound.every(m=>m.state!=='pending'&&m.state!=='sending'))break;await new Promise(r=>setTimeout(r,5));}
  const result=s.conversation(phone),rows=result.inbound;
  assert.equal(calls.length,1);assert.equal(rows.find(m=>m.id==='first-quick').state,'sent');
  assert.equal(rows.find(m=>m.id==='detail-quick').state,'grouped');
  assert.equal(rows.find(m=>m.id==='detail-quick').body,'50 PoE cameras');
  assert.ok(JSON.parse(result.customer.fields).some(f=>f.value.includes('50 PoE cameras')));
  assert.equal(result.customer.paused,1);
 }finally{s.close();}
});
test('human takeover during AI classification suppresses automatic delivery and preserves manually selected category',async()=>{
 const clock=1800000000000,phone='123456789',calls=[],cfg={enabled:true,key:'test',priority:'ai'};
 const rules=[{id:'r',intent:'Purchase',mode:'contains',keywords:['price'],priority:1,reply:'Sales',receptionMode:'quick',handoff:true}];
 let release,entered;const first=new Promise(resolve=>{entered=resolve;});
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,getIntentRecognition:()=>cfg,intentFetchImpl:async()=>{entered();return new Promise(resolve=>{release=resolve;});},fetchImpl:async()=>{calls.push('sent');return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 try{
  s.enqueue([{id:'ai-race',from:phone,name:'Customer',text:'What is the price for this arrangement?',timestamp:clock}]);
  await first;s.pause(phone,true);s.classifyCustomer(phone,'OEM/ODM');
  release(new Response('{}',{status:503}));
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);assert.equal(calls.length,0);
  const result=s.conversation(phone);assert.equal(result.customer.intent,'OEM/ODM');assert.equal(result.inbound[0].state,'paused');
 }finally{s.close();}
});

test('manual work is separate from unread; confirmed manual reply clears it and new inbound reopens it',async()=>{
 let clock=1800000000000;const phone='123456789';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async()=>({ok:true,json:async()=>({messages:[{id:'manual-out'}]})})});
 try{
  s.enqueue([{id:'ad-in',from:phone,name:'Customer',text:'Need cameras',timestamp:clock,referral:{type:'ad'}}]);s.pause(phone,true);
  s.markRead(phone,['ad-in']);assert.equal(s.search('', '', '',1,true).length,0);
  assert.equal(s.search('','','',1,false,'',false,true)[0].pending_manual,1);assert.equal(s.stats().all.adCustomers,1);
  clock+=1000;await s.manualReply(phone,'Hello','0123456789abcdef');
  assert.equal(s.search('','','',1,false,'',false,true).length,0);
  clock+=1000;s.enqueue([{id:'new-in',from:phone,name:'Customer',text:'New request',timestamp:clock}]);
  assert.equal(s.search('','','',1,false,'',false,true).length,1);
  s.pause(phone,false);assert.equal(s.search('','','',1,false,'',false,true).length,0);
 }finally{s.close();}
});

test('client sorting and optional cross-customer message search do not alter legacy search',async()=>{
 let clock=1800000000000;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  s.enqueue([{id:'older',from:'123456789',name:'Alice',text:'unique product inquiry',timestamp:clock}]);
  s.pause('123456789',true);clock+=1000;
  s.enqueue([{id:'newer',from:'987654321',name:'Bob',text:'different inquiry',timestamp:clock}]);
  assert.deepEqual(s.search('','','',1,false,'',false,false,'latest').map(x=>x.phone),['987654321','123456789']);
  assert.deepEqual(s.search('','','',1,false,'',false,false,'pending').map(x=>x.phone),['123456789','987654321']);
  assert.equal(s.search('unique product').length,0);
  assert.deepEqual(s.search('unique product','','',1,false,'',false,false,'','messages').map(x=>x.phone),['123456789']);
 }finally{s.close();}
});


test('reception statistics count confirmed same-period manual replies and distinct ad coverage, not sales conversions',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs'),clock=1800000000000;
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,attachment TEXT NOT NULL DEFAULT ''); CREATE INDEX messages_phone ON messages(phone,received); CREATE INDEX messages_received ON messages(received)");
 const wb=createWorkbench(db,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>clock,media:{get:()=>null}});
 try{
  const t=clock-100000,ad=JSON.stringify({type:'ad'}),put=db.prepare('INSERT INTO messages(id,phone,received,state,referral,attachment) VALUES(?,?,?,?,?,?)');
  put.run('a','111',t,'paused',ad,'');put.run('b','111',t+1000,'paused',ad,'');
  put.run('c','222',t,'sent',ad,'');put.run('d','333',t,'paused',ad,'');
  put.run('e','444',t,'paused','','');put.run('f','555',t,'history',ad,'');
  put.run('g','666',t,'call_received',ad,JSON.stringify({kind:'voice_call'}));
  put.run('h','777',t,'opted_out',ad,'');
  const out=db.prepare('INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?,?)');
  out.run('o1','111','reply',t+20000,'sent');out.run('o2','111','reply',t+30000,'sent');
  out.run('o3','333','reply',t+10000,'failed');out.run('o4','333','reply',t+10000,'device_history');
  out.run('o5','444','reply',t+40000,'device_sent');
  out.run('o6','333','reply',clock+1000,'sent');
  assert.deepEqual(wb.receptionStats().all,{eligibleCustomers:4,manualCustomers:2,avgManualMs:30000,adCustomers:3,adRepliedCustomers:2});
  assert.deepEqual(wb.receptionStats().today,wb.receptionStats().all);
  const cached=wb.receptionStats();cached.all.adCustomers=999;assert.equal(wb.receptionStats().all.adCustomers,3);
  out.run('o7','333','reply',t+10000,'device_sent');assert.equal(wb.receptionStats().all.adRepliedCustomers,3);
  assert.equal(wb.receptionStats().all.manualCustomers,3);
 }finally{db.close();}
});


test('oldest pending and lead-priority sorts distinguish live requests from historical imports and confirmed replies',async()=>{
 let clock=1800000000000;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async()=>({ok:true,json:async()=>({messages:[{id:'reply'}]})})});
 const add=(id,from,history=false)=>s.enqueue([{id,from,name:from,text:'inquiry',timestamp:clock,history}]);
 const search=sort=>s.search('','','',1,false,'',false,false,sort);
 try{
  add('history','111111111',true);s.pause('111111111',true);
  clock+=1000;add('old','222222222');s.pause('222222222',true);const first=clock;
  clock+=1000;add('new','333333333');s.pause('333333333',true);
  clock+=1000;add('second','222222222');
  const pending=search('waiting').filter(x=>x.pending_manual);
  assert.deepEqual(pending.map(x=>x.phone),['222222222','333333333']);assert.equal(pending[0].pending_since,first);
  assert.equal(search('priority')[0].pending_manual,1);
  assert.equal(s.contactRow('111111111').pending_manual,0);
  clock+=1000;await s.manualReply('222222222','Hello','0123456789abcdef');
  assert.equal(s.contactRow('222222222').pending_since,null);assert.equal(search('waiting')[0].phone,'333333333');
 }finally{s.close();}
});

test('intent distribution counts each current contact once and refreshes after reclassification',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT,intent TEXT,updated INTEGER);CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT,received INTEGER,state TEXT);");
  const wb=createWorkbench(db,{getSettings:()=>null,now:()=>1,media:{}});
  assert.deepEqual(wb.intentDistribution(),{purchase:0,distributor:0,oem:0,support:0});
  const add=db.prepare("INSERT INTO contacts(phone,name,intent,updated) VALUES(?,'Name',?,1)");
  for(const [n,intent] of [' Purchase ','购买','Distributor','OEM/ODM','Support','技术支持','Custom Purchase','Catalog','',null].entries())add.run(String(n+1),intent);
  db.exec("INSERT INTO messages(id,phone,received,state) VALUES('a','1',1,'sent'),('b','1',2,'sent')");
  assert.deepEqual(wb.intentDistribution(),{purchase:2,distributor:1,oem:1,support:2});
  const cached=wb.intentDistribution();cached.purchase=999;
  assert.equal(wb.intentDistribution().purchase,2);
  db.exec("UPDATE contacts SET intent='Support' WHERE phone='1'");
  assert.deepEqual(wb.intentDistribution(),{purchase:1,distributor:1,oem:1,support:3});
 }finally{db.close();}
});
