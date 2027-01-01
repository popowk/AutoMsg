'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createReception}=require('../src/whatsapp.cjs');
const {SAMPLES,assess,classifyDetailed,vector}=require('../src/cloud-intent.cjs');
const {mask,useful}=require('../src/intent-learning.cjs');
const rules=['Purchase','Distributor','OEM/ODM','Support'].map((intent,i)=>({
 id:'rule'+i,intent,mode:'contains',receptionMode:'quick',priority:10,
 keywords:[['buy'],['distributor'],['oem'],['support']][i],handoff:true,reply:intent,completion:intent
}));
const refs=new Map(Object.values(SAMPLES).flatMap((examples,i)=>examples.map(t=>[t,i])));
function unit(i){return Array.from({length:1024},(_,j)=>Number(j===i));}
const text='The display keeps flickering every night',para='The display keeps flickering each evening';
const phone='123456789',other='987654321';
function harness(t,{file=':memory:',backupRoot,fail=false,serviceRules=rules,enabled=true,fetchHook}={}){
 let clock=1800000000000;
 const sent=[],calls=[],cfg={enabled,key:'mock-key'};
 const account={enabled:true,kind:'native',phone:'12345',nativeSend:async(to,body,asset)=>{sent.push({to,body,asset});return {ok:true,id:'out'+sent.length};}};
 const intentFetchImpl=async(url,{body})=>{
  const {input}=JSON.parse(body);calls.push(input);
  if(fetchHook)await fetchHook(input);
  if(fail)return new Response('{}',{status:429});
  return Response.json({data:input.map((v,index)=>({index,embedding:unit(refs.get(v)??(v.includes('warehouse')?30:20))}))});
 };
 const s=createReception({file,backupRoot,account:'12345',now:()=>clock,getSettings:()=>account,getRules:()=>serviceRules,getIntentRecognition:()=>cfg,intentFetchImpl});
 t.after(()=>s.close());
 let seq=0;
 async function send(body,from=phone,history=true,extra={}){
  const id='a'+(++seq);
  s.enqueue([{id,from,name:'Private Customer',text:body,timestamp:clock,history,...extra}]);
  for(let i=0;i<300&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.ok(s.idle());return s.conversation(from).inbound.find(m=>m.id===id);
 }
 const learning=s.learning;
 const record=(m,overrides={})=>({id:m.id,phone:m.phone,revision:'',label:'support',status:'active',consent:true,...overrides});
 return {s,send,record,learning,calls,sent,cfg,account,advance:ms=>{clock+=ms;}};
}
test('redacts review texts and rejects non-business examples before embedding',async t=>{
 assert.doesNotMatch(mask('Ann Example, mail x@y.io +1 (234) 567-8900 https://abc.example','Ann Example'),/Ann|x@y|234|abc/);
 for(const s of ['Hello','1','OK','thank you','[number]','12345678','STOP'])assert.equal(useful(s),false,s);
 const {send,record,learning,calls}=harness(t);
 const a=await send('Hello'),b=await send(text);
 await assert.rejects(learning.save([record(a)]),/问候/);
 await assert.rejects(learning.save([record(b,{consent:false})]),/脱敏/);
 await assert.rejects(learning.save([record(b,{text:'Email x@y.io'})]),/脱敏/);
 await assert.rejects(learning.save([record(b,{label:'constructor'})]),/正确意向/);
 await assert.rejects(learning.save([record(b,{phone:other})]),/未找到/);
 assert.deepEqual(calls,[]);
});
test('operator suggestions and manual labels never train implicitly; approval is per message, atomic and revision checked',async t=>{
 const {s,send,record,learning,calls,sent}=harness(t);
 const a=await send(text+' Private Customer +441234567890'),b=await send('A warehouse question');
 const pair=record(a,{sync:true});
 await learning.save([pair],{operator:true});
 assert.equal(s.contactRow(phone).intent_manual,0);assert.equal(learning.active().length,0);
 const pending=learning.list({view:'pending'}).items[0];
 assert.equal(pending.status,'pending');assert.doesNotMatch(pending.body,/Private|44123/);
 await assert.rejects(learning.save([pair]),/标注已变更/);
 await learning.save([record(a,{status:'labeled',sync:true,revision:pending.revision})]);
 assert.equal(s.contactRow(phone).intent,'Support');assert.equal(calls.length,0);
 const approved=learning.detail(a.id,phone);
 await learning.save([record(a,{revision:approved.revision}),record(b,{label:'oem'})]);
 assert.equal(learning.active().length,2);assert.equal(calls.at(-1).length,2);assert.doesNotMatch(JSON.stringify(calls),/Private Customer|4412345/);
 s.utilities.clean(true);assert.equal(learning.list({view:'library'}).items.length,2);
 assert.equal(learning.list({view:'all',keyword:'warehouse'}).items.length,1);
 assert.equal(learning.list({view:'manual'}).items.length,2);assert.equal(sent.length,0);
 const latest=learning.detail(a.id,phone);
 await learning.save([record(a,{revision:latest.revision,status:'disabled'})]);assert.equal(learning.active().length,1);
 const {revision}=learning.detail(a.id,phone);await learning.save([record(a,{revision,status:'remove'})]);
 assert.equal(learning.detail(a.id,phone).status,'');assert.equal(s.contactRow(phone).intent,'Support');
});
test('model diagnostics explain low score, ambiguity, provider failure and safe fallback',async t=>{
 const base={support:.75,purchase:.42},query=vector(unit(0));
 assert.equal(assess(query,base).diagnostic.reason,'low_score');
 assert.equal(assess(query,{support:.9,purchase:.83}).diagnostic.reason,'close_scores');
 assert.equal(assess(query,base,[{label:'purchase',embedding:query}]).diagnostic.source,'sample');
 assert.equal((await classifyDetailed({enabled:true,key:'k'},text,async()=>new Response('',{status:429}))).diagnostic.reason,'rate_limit');
 const {send,learning}=harness(t);
 const response=await send(text,phone,false);
 const log=learning.list().signals[0];
 assert.equal(log.state,'unresolved');assert.equal(log.diagnostic.reason,'low_score');
 assert.equal(log.diagnostic.margin,0);assert.ok(log.diagnostic.second);
 assert.doesNotMatch(JSON.stringify(log),/flickering|123456789|mock-key/);
 assert.equal(JSON.parse(response.decision_trace).diagnostic.reason,'low_score');
});
test('approved local examples affect eligible new customers, not greetings, explicit requests or another account',async t=>{
 const {send,record,learning,calls}=harness(t);
 const sample=await send(text);
 await learning.save([record(sample)]);
 const n=calls.length,live=await send(para,other,false);
 assert.equal(live.intent,'Support');assert.equal(JSON.parse(live.decision_trace).diagnostic.source,'sample');assert.equal(calls.length,n+1);
 const explicit=await send('I want to become a distributor','178901234',false);
 assert.equal(explicit.intent,'Distributor');assert.equal(calls.length,n+1);
 const second=harness(t);
 assert.equal(second.learning.active().length,0);
 assert.notEqual((await second.send(para,other,false)).intent,'Support');
});
test('hold-out replay uses cached vectors, no deliveries or training on the test customer or identical phrases',async t=>{
 const {s,send,record,learning,calls,sent}=harness(t);
 const a=await send(text),b=await send(para,other),c=await send(para),d=await send(text,'159637852');
 await learning.save([record(a),...([b,c,d].map(m=>record(m,{status:'validation'})))]);
 const n=calls.length,summary=JSON.stringify(s.summary()),r=learning.replay();
 assert.equal(r.heldOut,true);assert.equal(r.rows.length,3);
 assert.deepEqual(r.rows.map(v=>v.peers).sort(),[0,0,1]);
 assert.equal(r.groups[0].before,0);assert.equal(r.groups[0].after,1);assert.equal(r.groups[0].gained,1);
 assert.equal(calls.length,n);assert.equal(sent.length,0);assert.equal(JSON.stringify(s.summary()),summary);
});
test('duplicates, contradicting vectors, stale permissions and provider failures do not partially activate batches',async t=>{
 const {send,record,learning}=harness(t);
 const a=await send(text),b=await send(para),c=await send('A warehouse inquiry');
 await assert.rejects(learning.save([record(a),record(b,{label:'purchase'})]),/分类冲突/);
 assert.equal(learning.active().length,0);
 await learning.save([record(a)]);
 await assert.rejects(learning.save([record(c),record(b)]),/重复/);
 assert.equal(learning.active().length,1);
 let ok=true;
 const changed=harness(t,{fetchHook:async()=>{ok=false;}});
 const sample=await changed.send(text);
 await assert.rejects(changed.learning.save([changed.record(sample)],{allowed:()=>ok}),/变更/);
 assert.equal(changed.learning.active().length,0);
 const bad=harness(t,{fail:true}),failed=await bad.send(text);
 await assert.rejects(bad.learning.save([bad.record(failed)]),/rate_limit/);assert.equal(bad.learning.list().counts.total,0);
});
test('reopening a database preserves vectors; old and transferred backups cannot activate new replies',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-learning-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const opts={file:path.join(root,'a.sqlite'),backupRoot:path.join(root,'backup')};
 const a=harness(t,opts),m=await a.send(text);await a.learning.save([a.record(m)]);a.s.close();
 const next=harness(t,opts);
 assert.equal(next.learning.active().length,1);
 const data=next.s.backups.portableData([]),b=harness(t,{backupRoot:path.join(root,'target')});
 b.s.backups.importData(data);assert.equal(b.learning.list({view:'library'}).items[0].status,'labeled');
 assert.equal(b.learning.active().length,0);
 const copy=next.s.backups.snapshot([]),sample=next.learning.detail(m.id,phone);
 await next.learning.save([{...sample,status:'remove'}]);next.s.backups.restore(copy.id);
 assert.equal(next.learning.detail(m.id,phone).status,'labeled');
 delete data.tables.intent_reviews;
 const older=harness(t,{backupRoot:path.join(root,'older')});older.s.backups.importData(data);
 assert.equal(older.learning.active().length,0);
});

test('active examples respect menu scope, takedown, excluded rules and late sample removal',async t=>{
 const {learning,send,record,sent}=harness(t);
 const sample=await send(text);
 await learning.save([record(sample)]);
 await send('Hello',other,false);
 const choice=await send(para,other,false);
 assert.equal(choice.intent,'Support');assert.equal(JSON.parse(choice.decision_trace).diagnostic.mode,'menu');
 assert.equal(sent.length,2);
 const {simulateConversation}=require('../src/reception-tools.cjs');
 const fetchImpl=async(url,{body})=>Response.json({data:JSON.parse(body).input.map((x,index)=>({index,embedding:unit(refs.get(x)??20)}))});
 const options={compareAI:true,fetchImpl,samples:learning.active},settings={enabled:true,key:'sim-test'};
 const ad=await simulateConversation(rules,['Hello',para],settings,{...options,advertisement:true});
 assert.equal(ad.turns[1].reason.kind,'ad_handoff');assert.equal(ad.turns[1].mediaId,'');
 const missing=await simulateConversation(rules.slice(0,3),['Hello',para],settings,options);
 assert.equal(missing.turns[1].reason.kind,'menu_handoff');
 const sim=await simulateConversation(rules,['Hello',para],settings,options);
 assert.equal(sim.turns[1].intent,'Support');assert.equal(sim.comparison.diagnostic.source,'sample');
 let starting,release;
 const started=new Promise(r=>{starting=r;}),blocked=new Promise(r=>{release=r;});
 const h=harness(t,{fetchHook:async input=>{if(input[0]===para){starting();await blocked;}}});
 const row=await h.send(text);await h.learning.save([h.record(row)]);
 const pending=h.send(para,other,false);await started;
 await h.learning.save([{...h.learning.detail(row.id,phone),status:'disabled'}]);
 release();assert.notEqual((await pending).intent,'Support');
});
test('nearby competing samples cannot disappear across the activation cutoff',()=>{
 const q=vector(unit(0));
 const similar=score=>{const v=unit(0);v[0]=score;v[1]=Math.sqrt(1-score*score);return vector(v);};
 const a=assess(q,{support:.31,purchase:.27},[{label:'purchase',embedding:similar(.85)},{label:'support',embedding:similar(.83)}]);
 assert.equal(a.result,null);assert.equal(a.diagnostic.reason,'close_scores');
});
test('history filters paginate incoming messages without marking them read or acting on a reply',async t=>{
 const {learning,send,s,sent}=harness(t);
 for(let i=0;i<14;i++)await send('A message about a flickering display '+i);
 s.classifyCustomer(phone,'Distributor',true);
 const n=s.unreadCount(),before=s.contactRow(phone);
 const first=learning.list(),next=learning.list({page:2});
 assert.equal(first.items.length,12);assert.equal(first.more,true);assert.equal(next.items.length,2);
 assert.equal(new Set([...first.items,...next.items].map(m=>m.id)).size,14);
 assert.throws(()=>learning.list({view:'__proto__'}));assert.throws(()=>learning.list({page:'-1'}));
 assert.equal(sent.length,0);assert.deepEqual(s.unreadCount(),n);assert.deepEqual(s.contactRow(phone),before);
});

test('the live trace and replay preserve a document request without changing the purchase action',async t=>{
 const {s,send,record,learning,calls,sent}=harness(t);
 const req=await send('Please share your product catalogue',other,false);
 assert.equal(req.intent,'Purchase');assert.equal(s.contactRow(other).intent,'Purchase');
 assert.equal(JSON.parse(req.decision_trace).recognizedIntent,'Catalog');
 assert.equal(learning.detail(req.id,other).original,'Catalog');
 assert.equal(calls.length,0);assert.equal(sent.length,1);
 await learning.save([record(req,{status:'validation',label:'catalog'})]);
 const n=calls.length,report=learning.replay();
 assert.equal(report.rows[0].after,'catalog');assert.equal(report.rows[0].before,'catalog');
 assert.equal(s.utilities.corrections().rows.length,0);
 assert.equal(calls.length,n);assert.equal(sent.length,1);
});
test('menu replay consults only a prior delivered opener and never sends or exposes it',async t=>{
 const {send,record,learning,calls,sent,cfg}=harness(t);
 const opening='Our recorder is installed in warehouse Delta',detail='It keeps restarting';
 // Simulate a prior unresolved menu answer without using real credentials.
 const orig=await send(opening,other,false);
 assert.equal(JSON.parse(orig.decision_trace).kind,'directory');
 const follow=await send(detail,other,false);
 assert.equal(follow.intent,'Support');assert.equal(sent.length,2);
 assert.equal(JSON.parse(follow.decision_trace).kind,'device_fault');
 // Store the actual menu answer and replay with its original context.
 assert.equal(learning.detail(follow.id,other).mode,'menu');
 await learning.save([record(follow,{status:'validation'})]);
 const n=calls.length,report=learning.replay();
 assert.equal(report.rows[0].usedContext,true);assert.equal(report.rows[0].after,'support');
 assert.doesNotMatch(JSON.stringify(report),/Delta|warehouse/);
 assert.equal(calls.length,n);assert.equal(sent.length,2);
 assert.equal(cfg.enabled,true);
});
test('a new trial or sales request cannot reopen a paused customer or change a manual category',async t=>{
 const {s,send,sent,calls}=harness(t);
 await send('Hello',other,false);
 await send('1',other,false);
 assert.equal(s.contactRow(other).paused,1);
 s.classifyCustomer(other,'OEM/ODM',true);
 const deliveries=sent.length,requests=calls.length;
 for(const text of ['Could we get a sample for evaluation?', 'I need your regional sales contact']){
  assert.equal((await send(text,other,false)).state,'paused');
 }
 assert.equal(s.contactRow(other).intent,'OEM/ODM');assert.equal(s.contactRow(other).intent_manual,1);
 assert.equal(sent.length,deliveries);assert.equal(calls.length,requests);
});
test('a staff reply, expired menu or future device mention cannot supply replay evidence',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'intent-context-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const file=path.join(tmp,'test.sqlite');
 const {learning,send,record,calls,sent}=harness(t,{file});
 const first=await send('My NVR is installed at home',other,false);
 const follow=await send('It keeps restarting',other,false);
 // The scoring target is deliberately unrelated to either turn.
 await learning.save([record(follow,{label:'distributor',status:'validation'})]);
 const n=calls.length,db=new DatabaseSync(file);t.after(()=>db.close());
 const replay=()=>learning.replay().rows[0];
 assert.equal(replay().after,'support');assert.equal(replay().usedContext,true);
 const shift=db.prepare('UPDATE messages SET received=? WHERE id=?');
 shift.run(follow.received+1,first.id);
 assert.equal(replay().usedContext,false);
 shift.run(follow.received-600000,first.id);
 assert.equal(replay().usedContext,false);
 shift.run(follow.received-1000,first.id);
 db.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?, 'sent')").run('staff',other,'Our staff response',follow.received-100);
 assert.equal(replay().usedContext,false);
 assert.notEqual(replay().after,'support');assert.notEqual(replay().after,'distributor');
 assert.equal(calls.length,n);assert.equal(sent.length,2);
});

test('expired normal, ad and form states allow a fresh semantic check without reusing an old answer',async t=>{
 for(const kind of ['menu','ad','form']){
  const serviceRules=kind==='form'?[{...rules[0],receptionMode:undefined,steps:[{field:'Product',question:'Which product?',type:'text'}]},...rules.slice(1)]:rules;
  const h=harness(t,{serviceRules});
  const sample=await h.send(text);
  await h.learning.save([h.record(sample)]);
  const opening=await h.send(kind==='form'?'buy':'Hello',other,false,kind==='ad'?{referral:{type:'ad'}}:{});
  assert.equal(opening.state,'sent');
  if(kind==='ad')assert.equal(JSON.parse(opening.decision_trace).kind,'ad_choice');
  h.s.classifyCustomer(other,'Distributor',true);
  h.advance(1800000);
  const n=h.calls.length,back=await h.send(para,other,false);
  assert.equal(back.intent,'Support',kind);
  assert.equal(h.calls.length,n+1);
  assert.equal(h.sent.length,2);
  assert.equal(h.s.contactRow(other).intent,'Distributor');
  const trace=JSON.parse(back.decision_trace);
  assert.equal(trace.diagnostic.mode,'unmatched');assert.equal(trace.menuMode,undefined);
 }
});

test('expired advertisements never select stale options or classify bare numbers and links',async t=>{
 for(const value of ['1','2','+1 555 000 1234','https://example.org/a','visitor@example.org']){
  const h=harness(t);
  await h.send('Hi',other,false,{referral:{type:'ad'}});
  h.advance(1800001);
  const next=await h.send(value,other,false);
  assert.notEqual(next.state,'sent',value);
  assert.equal(h.sent.length,1);assert.equal(h.calls.length,0);
 }
});

test('an active ad cannot leak into another intent when its menu expires during classification',async t=>{
 const h=harness(t,{fetchHook:async input=>{if(input.includes(para))h.advance(1);}});
 await h.send('Hi',other,false,{referral:{type:'ad'}});
 h.advance(1799999);
 const next=await h.send(para,other,false);
 assert.equal(next.state,'paused');assert.equal(h.sent.length,1);
 assert.ok(h.calls.length>0);assert.match(next.error,/流程已变化/);
});

test('expiry retains confirmation safeguards and never treats a stale choice as consent to a PDF',async t=>{
 const h=harness(t,{serviceRules:rules.map(r=>({...r,handoff:false}))});
 await h.send('technical support',other,false);
 const follow=await h.send('I want to become a dealer',other,false);
 assert.equal(JSON.parse(follow.decision_trace).kind,'intent_confirmation');
 h.advance(1800000);
 const n=h.calls.length;
 const next=await h.send('2',other,false);
 assert.equal(JSON.parse(next.decision_trace).kind,'confirmation_handoff');
 assert.equal(h.calls.length,n);assert.equal(h.s.contactRow(other).paused,1);assert.ok(!h.sent.at(-1).asset);
});

test('review-only labels stay separate from both comparison sets and show attachment risk without sending',async t=>{
 const h=harness(t,{serviceRules:rules.map((r,i)=>i===0?{...r,completionMediaId:'catalog-pdf'}:r)});
 const a=await h.send('I want to buy a camera'),b=await h.send('What is the name of your software?');
 const c=await h.send('cloudy skies at noon'),d=await h.send(text,other),e=await h.send(para,'123123123');
 await h.learning.save([h.record(a,{status:'labeled',label:'support'}),h.record(b,{status:'labeled',label:'technical'}),h.record(c,{status:'labeled'}),h.record(d),h.record(e,{status:'validation'})]);
 const n=h.calls.length,unread=h.s.unreadCount(),before=JSON.stringify(h.s.summary());
 const r=h.learning.replay('labeled');
 assert.deepEqual(r.summary,{total:3,matched:1,unresolved:1,different:1});
 assert.equal(h.learning.list({view:'labeled'}).items.length,3);
 assert.equal(r.rows.find(x=>x.text===a.body).attachment,true);
 assert.equal(r.rows.find(x=>x.text===b.body).attachment,false);
 assert.deepEqual(r.coverage,{first:3,menu:0,ad:0});
 assert.doesNotMatch(JSON.stringify(r),/catalog-pdf|123456789|embedding|Private Customer|mock-key/);
 assert.throws(()=>h.learning.replay('__proto__'),/范围/);
 const independent=h.learning.replay(),cross=h.learning.replay('active');
 assert.equal(independent.heldOut,true);assert.equal(independent.rows.length,1);assert.equal(independent.rows[0].text,para);
 assert.equal(cross.heldOut,false);assert.equal(cross.rows.length,1);assert.equal(cross.rows[0].text,text);
 assert.equal(cross.rows[0].peers,0);assert.equal(h.learning.active().length,1);
 assert.equal(h.calls.length,n);assert.equal(h.sent.length,0);assert.deepEqual(h.s.unreadCount(),unread);
 assert.equal(JSON.stringify(h.s.summary()),before);
});
test('ad cross-check counts the actual menu and does not turn an out-of-menu result into a sales attachment',async t=>{
 const h=harness(t);
 await h.send('Hi',other,false,{referral:{type:'ad'}});
 const answer=await h.send('Distributer Kenya?',other,false);
 assert.equal(answer.intent,'Local distributor inquiry');assert.ok(!h.sent.at(-1).asset);
 await h.learning.save([h.record(answer,{label:'dealer',status:'validation'})]);
 const n=h.calls.length,report=h.learning.replay();
 assert.deepEqual(report.coverage,{first:0,menu:0,ad:1});
 assert.equal(report.rows[0].after,'dealer');assert.equal(h.calls.length,n);
});

test('a near miss on a second eligible intent cannot inflate the winning margin',()=>{
 const q=vector(unit(0)),v=unit(0);v[0]=.83;v[1]=Math.sqrt(1-v[0]**2);
 const rival={label:'support',embedding:vector(v)};
 const close=assess(q,{purchase:.9,support:.78,technical:.79},[rival]);
 assert.equal(close.result,null);assert.equal(close.diagnostic.reason,'close_scores');
 assert.equal(close.diagnostic.second,'support');assert.equal(close.diagnostic.margin,.07);
 assert.equal(assess(q,{support:.78,purchase:.21},[rival]).result.intent,'support');
 assert.equal(assess(q,{support:.74,purchase:.21},[rival]).result,null);
});
test('priority review keeps actionable misses after log cleanup, deduplicates within a customer and leaves decisions untouched',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'review-queue-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const file=path.join(tmp,'test.sqlite'),h=harness(t,{file}),db=new DatabaseSync(file);
 t.after(()=>db.close());
 const trace=db.prepare('UPDATE messages SET state=?,intent=?,decision_trace=? WHERE id=?');
 const add=async(body,who,kind,options={})=>{
  const msg=await h.send(body,who);
  trace.run(options.state||'sent',options.intent||'',JSON.stringify({kind,language:'en',...options.trace}),msg.id);
  return msg;
 };
 const old=await add('Older incomplete request',other,'conflict');
 h.advance(8*86400000);
 const a=await add('Please find this equipment Private Customer',phone,'conflict');
 const b=await add('Please find this equipment Private Customer',phone,'conflict',{state:'paused'});
 const different=await add(a.body,other,'conflict');
 const menu=await add(a.body,phone,'menu_handoff',{trace:{menuMode:'menu'}});
 const miss=await add('The mobile screen is blank',phone,'unmatched',{state:'paused'});
 const low=await add('Can I ask about fitting this?',other,'directory',{trace:{diagnostic:{reason:'low_score',mode:'unmatched'}}});
 const locked=await add('The picture is distorted',phone,'match',{intent:'Purchase'});
 const suggestion=await add('A new proposal',other,'match');
 await h.learning.save([h.record(suggestion)],{operator:true});
 h.s.classifyCustomer(phone,'Support',true);
 for(const value of ['Hello','ok','1','Hola buenos días','+441234567890'])await add(value,phone,'conflict');
 const off=await add('Device firmware question','188800000','conflict');
 db.prepare('UPDATE contacts SET opted_out=1 WHERE phone=?').run(off.phone);
 h.s.utilities.clean(true);
 const before=JSON.stringify(h.s.summary()),unread=h.s.unreadCount();
 const page=()=>h.learning.list({view:'priority'});
 const r=page();assert.equal(r.review.total,7);assert.equal(r.review.repeats,1);assert.equal(r.review.customers,2);
 assert.deepEqual(r.items.slice(0,2).map(m=>m.id),[suggestion.id,locked.id]);
 assert.equal(r.items.find(m=>m.id===b.id).repeatCount,2);
 for(const [item,reason] of [[different,'conflict'],[menu,'handoff'],[miss,'paused'],[low,'uncertain']]){
  assert.equal(r.items.find(m=>m.id===item.id)?.reviewReason,reason);
 }
 assert.equal(r.items.find(m=>m.id===low.id).mode,'first');
 assert.ok(!r.items.some(m=>m.id===old.id||m.id===off.id));
 assert.doesNotMatch(JSON.stringify(r),/Private Customer|441234567890|mock-key/);
 assert.equal(h.learning.list({view:'priority',keyword:'screen',lang:'en'}).review.total,1);
 assert.equal(h.learning.list({view:'priority',lang:'zh'}).items.length,0);
 assert.equal(h.learning.list({view:'priority',page:2}).items.length,0);
 assert.deepEqual(h.s.unreadCount(),unread);assert.equal(JSON.stringify(h.s.summary()),before);
 assert.equal(h.sent.length,0);assert.equal(h.calls.length,0);
 await h.learning.save([h.record(a,{status:'labeled'})]);
 const ids=page().items.map(m=>m.id);
 assert.ok(!ids.includes(b.id));assert.ok(ids.includes(menu.id)&&ids.includes(different.id));
 assert.equal(h.s.contactRow(phone).intent_manual,1);
 assert.equal(h.learning.detail(b.id,phone).status,'');
});
test('priority review is bounded before filtering, retains the full queue and paginates deterministically',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'review-cap-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const file=path.join(tmp,'test.sqlite'),h=harness(t,{file}),db=new DatabaseSync(file);
 t.after(()=>db.close());
 const msg=await h.send('First question');
 db.exec('BEGIN');
 const add=db.prepare("INSERT INTO messages(id,phone,name,body,received,state,decision_trace) SELECT ?,phone,name,?,received,'paused',? FROM messages WHERE id=?");
 for(let i=0;i<501;i++)add.run('case'+i,'Screen question '+i,'{"kind":"unmatched"}',msg.id);
 db.exec('COMMIT');
 const first=h.learning.list({view:'priority'}),second=h.learning.list({view:'priority',page:2});
 assert.equal(first.review.scanned,500);assert.equal(first.review.capped,true);assert.equal(first.review.total,500);
 assert.equal(first.items[0].id,'case500');assert.equal(first.items.length,12);assert.equal(first.more,true);
 assert.equal(second.items[0].id,'case488');
 assert.equal(h.learning.list({view:'queue',page:42}).items.length,9);
 assert.equal(h.learning.list({view:'all',keyword:'First question'}).items[0].id,msg.id);
});

test('a holiday exchange leaves the first real enquiry available and never calls the semantic provider',async t=>{
 const {s,send,calls,sent,advance}=harness(t);
 const greeting=await send('Happy New Year 2027!',phone,false);
 assert.equal(greeting.intent,'节日问候');assert.equal(s.contactRow(phone).intent,'');
 assert.equal(calls.length,0);assert.equal(sent.length,1);assert.equal(useful(greeting.body),false);
 advance(65000);
 const hello=await send('Hi',phone,false);
 assert.equal(JSON.parse(hello.decision_trace).kind,'directory');
 assert.equal((await send('4',phone,false)).intent,'Support');
});
test('observed agreement uses the original receipt and approved labels, not live categories or a new replay',async t=>{
 const {s,send,advance,record,learning,calls,sent}=harness(t,{enabled:false});
 const imported=await send('Old technical details','111222333');
 const doc=await send('Please share your product catalogue',other,false);
 await send('Hi',phone,false);advance(2000);
 const menu=await send('4',phone,false);
 assert.equal(menu.intent,'Support');advance(10000);
 const missed=await send('Another detail here',phone,false);
 assert.equal(missed.state,'paused');assert.equal(missed.intent,'');
 s.classifyCustomer(other,'Distributor',true);
 await learning.save([record(doc,{status:'labeled',label:'catalog'}),record(menu,{status:'labeled'}),record(missed,{status:'labeled'}),record(imported,{status:'labeled'})]);
 const before=[sent.length,calls.length],r=learning.replay().observed;
 assert.deepEqual(r.all,{total:3,matched:2,unresolved:1});
 assert.deepEqual(r.menu,{total:1,matched:1,unresolved:0});
 assert.deepEqual(r.natural,{total:2,matched:1,unresolved:1});
 assert.deepEqual(r.paused,{total:1,matched:0,unresolved:1});
 assert.equal(r.recent.total,3);advance(8*86400000);
 assert.equal(learning.replay().observed.recent.total,0);
 assert.deepEqual([sent.length,calls.length],before);
});
test('a local translation cue can be recovered from an old decision and clears after a confirmed reply',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'legacy-cue-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'test.sqlite'),{s,send,advance,calls,sent}=harness(t,{file}),db=new DatabaseSync(file);
 t.after(()=>db.close());
 await send('Distributer Kenya?',phone,false);advance(4000);
 const a=await send('Pls sent to English translation',phone,false);
 assert.equal(a.state,'paused');
 db.prepare("UPDATE messages SET intent='',decision_trace=? WHERE id=?").run('{"kind":"unmatched"}',a.id);
 const before=[sent.length,calls.length],view=s.conversation(phone,true);
 assert.match(view.followupHint,/英语/);
 assert.equal(view.customer.pending_manual,1);assert.equal(view.customer.last_manual_at,null);
 assert.equal(db.prepare('SELECT intent FROM messages WHERE id=?').get(a.id).intent,'');
 advance(1000);await send('We will reply in English.',phone,false,{outgoing:true});
 const done=s.conversation(phone,true);
 assert.ok(done.customer.last_manual_at);assert.equal(done.customer.pending_manual,0);
 assert.equal(done.followupHint,undefined);assert.deepEqual([sent.length,calls.length],before);
});
test('an installer describing projects can add a list after takeover without another reply or a PDF',async t=>{
 const {s,send,advance,calls,sent,learning,record}=harness(t);
 await send('We are CCTV installers.',phone,false);advance(8000);
 await send('We are working on projects.',phone,false);
 assert.equal(s.contactRow(phone).paused,1);
 const before=[sent.length,calls.length];
 s.classifyCustomer(phone,'Distributor',true);advance(22000);
 const row=await send('Tenders, schools and hotel projects.',phone,false);
 assert.equal(row.intent,'Commercial inquiry');assert.equal(row.state,'paused');assert.equal(row.reply,'');
 assert.equal(JSON.parse(row.decision_trace).context,'project_scope');
 assert.match(s.conversation(phone,true).followupHint,/工程场景/);
 assert.equal(s.contactRow(phone).intent,'Distributor');assert.equal(s.contactRow(phone).intent_manual,1);
 await learning.save([record(row,{label:'project',status:'labeled'})]);
 const check=learning.replay('labeled').rows[0];
 assert.equal(check.actual,'project');assert.equal(check.usedContext,true);assert.equal(check.attachment,false);
 assert.deepEqual([sent.length,calls.length],before);
});
test('a previously missed short thread can replay before and after takeover without rewriting the original decision',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'test.sqlite'),{s,send,advance,sent,learning,record}=harness(t,{file,enabled:false}),db=new DatabaseSync(file);
 t.after(()=>db.close());
 for(const from of [phone,other]){
  const a=await send('We have been working with CCTV for 8 years.',from);
  advance(6000);const b=await send('We work on projects.',from);
  db.prepare("UPDATE messages SET state='unmatched',decision_trace=? WHERE id IN (?,?)").run('{"kind":"unmatched"}',a.id,b.id);
  if(from===other)s.pause(from,true);
  advance(20000);const row=await send('Public tenders and school projects.',from,false);
  assert.equal(row.intent,'Commercial inquiry');assert.equal(row.state,from===other?'paused':'sent');
  assert.equal(s.contactRow(from).paused,1);
  await learning.save([record(row,{label:'project',status:'labeled'})]);
 }
 assert.equal(sent.length,1);assert.ok(!sent[0].asset);
 assert.equal(learning.replay('labeled').summary.matched,2);
 assert.equal(db.prepare("SELECT count(*) n FROM messages WHERE state='unmatched'").get().n,4);
});
test('a short device status bridges a restart but not another customer or an intervening response',async t=>{
 const {s,send,advance,sent}=harness(t,{enabled:false});
 await send('My NVR',phone,false);advance(10000);
 await send('After rebooting',phone,false);advance(10000);
 const row=await send('Still offline',phone,false);
 assert.equal(row.intent,'Support');assert.equal(row.state,'sent');assert.ok(!sent.at(-1).asset);
 assert.equal(JSON.parse(row.decision_trace).kind,'device_status');
 assert.notEqual((await send('Still offline',other,false)).intent,'Support');
 advance(4000);await send('My camera',other,false);advance(3000);
 await send('Is this about an invoice?',other,false,{outgoing:true});advance(4000);
 const late=await send('Still offline',other,false);
 assert.equal(late.state,'paused');assert.notEqual(late.intent,'Support');
});
test('a paused status report preserves the operator, uses no AI and replays without a sales file',async t=>{
 const {s,send,learning,record,calls,sent,advance}=harness(t);
 await send('I need technical support',phone,false);
 assert.equal(s.contactRow(phone).paused,1);
 const before=[calls.length,sent.length];
 s.classifyCustomer(phone,'OEM/ODM',true);
 advance(20000);
 const answer=await send('Still offline',phone,false);
 assert.equal(answer.state,'paused');assert.equal(answer.intent,'Support');assert.equal(answer.reply,'');
 const trace=JSON.parse(answer.decision_trace);
 assert.equal(trace.kind,'handoff_context');assert.equal(trace.context,'symptom');
 assert.match(s.conversation(phone,true).followupHint,/设备还是技术人员/);
 assert.doesNotMatch(answer.decision_trace,/technical support|Private Customer|123456789/i);
 assert.equal(s.contactRow(phone).intent,'OEM/ODM');assert.equal(s.contactRow(phone).intent_manual,1);
 assert.equal(s.contactRow(phone).paused,1);
 await learning.save([record(answer,{status:'labeled'})]);
 const report=learning.replay('labeled');
 assert.equal(report.coverage.paused,1);assert.equal(report.rows[0].actual,'support');
 assert.equal(report.rows[0].attachment,false);assert.equal(report.rows[0].usedContext,true);
 assert.deepEqual([calls.length,sent.length],before);
});
test('same customer and sent question required for a late quantity; no automatic reply or notification read',async t=>{
 const {s,send,advance,calls,sent}=harness(t);
 await send('How many do you need?',phone,false,{outgoing:true});
 await send('Hello',other);s.pause(other,true);
 advance(13*3600000);
 const a=await send('8 pic',phone,false),b=await send('8 pic',other,false);
 assert.equal(a.state,'paused');assert.equal(a.intent,'Purchase');assert.equal(JSON.parse(a.decision_trace).context,'quantity');
 assert.equal(b.state,'paused');assert.equal(b.intent,'');
 assert.equal(s.contactRow(phone).intent,'Purchase');assert.equal(s.contactRow(other).intent,'');
 assert.equal(a.unread,1);assert.equal(b.unread,1);
 assert.equal((await send('6 pic',phone,false)).intent,'');
 assert.equal(calls.length,0);assert.equal(sent.length,0);
});
test('a clear new request updates only automatic categories during takeover; resume and opt-out are boundaries',async t=>{
 const {s,send,advance,calls,sent}=harness(t);
 await send('I want to become a dealer',phone,false);
 const before=[calls.length,sent.length];
 advance(5000);
 assert.equal((await send('For Nepal',phone,false)).intent,'Distributor');
 advance(5000);
 const fault=await send('I forgot my recorder password',phone,false);
 assert.equal(fault.intent,'Support');assert.equal(s.contactRow(phone).intent,'Support');
 assert.equal(s.contactRow(phone).paused,1);
 advance(5000);s.pause(phone,false);s.pause(phone,true);advance(5000);
 assert.equal((await send('Offline',phone,false)).intent,'');
 await send('STOP',phone,false);
 assert.equal((await send('I want to become a dealer',phone,false)).state,'opted_out_hold');
 assert.equal(s.contactRow(phone).intent,'Support');
 assert.deepEqual([calls.length,sent.length],before);
});
test('a missing legacy ad mode is recovered only after a delivered, unexpired and uninterrupted menu',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ad-context-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const file=path.join(tmp,'ad.sqlite'),{send,advance,learning,record,calls,sent}=harness(t,{file}),db=new DatabaseSync(file);
 t.after(()=>db.close());
 const menu=await send('Hello',phone,false,{referral:{type:'ad'}});
 advance(20000);
 const reply=await send('I want to be your regional distributor',phone,false);
 await learning.save([record(reply,{label:'distributor',status:'validation'})]);
 const before=[calls.length,sent.length];
 db.prepare("UPDATE intent_reviews SET mode='first' WHERE id=?").run(reply.id);
 db.prepare("UPDATE messages SET decision_trace='{}' WHERE id=?").run(reply.id);
 const replay=()=>learning.replay();
 const r=replay();assert.equal(r.rows[0].mode,'ad');assert.equal(r.rows[0].after,'distributor');
 assert.equal(r.coverage.ad,1);assert.equal(r.groups[0].total,1);
 assert.equal(r.adChecks.rows.length,36);assert.deepEqual(r.adChecks.rows.filter(x=>!x.passed),[]);
 assert.equal(learning.detail(reply.id,phone).mode,'ad');
 assert.equal(learning.detail(menu.id,phone).mode,'first');
 const update=db.prepare('UPDATE messages SET state=?,received=?,auto_sent_at=? WHERE id=?');
 update.run('failed',menu.received,0,menu.id);assert.equal(replay().rows[0].mode,'first');
 update.run('sent',menu.received,reply.received+1,menu.id);assert.equal(replay().rows[0].mode,'first');
 update.run('sent',reply.received-1800000,0,menu.id);assert.equal(replay().rows[0].mode,'first');
 update.run('sent',menu.received,menu.received,menu.id);
 db.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?, 'sent')").run('intervening',phone,'A manual reply',menu.received+3000);
 assert.equal(replay().rows[0].mode,'first');assert.deepEqual([calls.length,sent.length],before);
 assert.equal(db.prepare('SELECT mode FROM intent_reviews WHERE id=?').get(reply.id).mode,'first');
});

test('a burst of image albums retains the original support request across short diagnostic captions',async t=>{
 const {DatabaseSync}=require('node:sqlite');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'image-context-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'test.sqlite'),{s,send,advance,calls,sent}=harness(t,{file}),db=new DatabaseSync(file);
 t.after(()=>db.close());
 const start=await send('I need technical support',phone,false);
 const counts=[calls.length,sent.length];
 const add=db.prepare('INSERT INTO messages(id,phone,name,body,received,state,attachment,decision_trace) VALUES(?,?,?,?,?,?,?,?)');
 for(let i=0;i<3;i++){
  const ts=start.received+(i+1)*20000;
  add.run('marker'+i,phone,'','',ts,'unsupported','','{}');
  for(let j=0;j<3;j++)add.run('photo'+i+j,phone,'','',ts+1000,'paused','{"type":"image"}','{"kind":"image"}');
 }
 advance(90000);
 for(const body of ['Este es mi equipo','Fecha 02/07/2026','Jovisión']){
  const row=await send(body,phone,false);
  assert.equal(row.state,'paused');assert.equal(row.intent,'Support');
  assert.equal(JSON.parse(row.decision_trace).context,'equipment');
  assert.match(s.conversation(phone,true).followupHint,/设备资料/);
  advance(10000);
 }
 assert.deepEqual([calls.length,sent.length],counts);
});


const {clearRequest}=require('../src/handoff-correction.cjs');
const fault='My camera is not working';
async function tick(h,ms){
 h.advance(ms);await h.s.drain();
 for(let i=0;i<100&&!h.s.idle();i++)await new Promise(r=>setImmediate(r));
 assert.ok(h.s.idle());
}
async function pendingFix(h){
 const first=await h.send('I want to buy cameras',phone,false);
 assert.equal(first.state,'sent');
 assert.equal(first.intent,'Purchase');
 assert.ok(h.s.conversation(phone).customer.paused);
 h.advance(10000);
 const next=await h.send(fault,phone,false);
 assert.equal(next.intent,'Support');
 assert.equal(next.state,'paused');
 assert.equal(h.sent.length,1);
 return next;
}
test('a system handoff can correct a confirmed wrong reply once at five minutes, staying paused',async t=>{
 const h=harness(t,{enabled:false}),m=await pendingFix(h);
 await tick(h,289999);assert.equal(h.sent.length,1);
 await tick(h,1);
 assert.equal(h.sent.length,2);
 assert.match(h.sent[1].body,/technical support/i);
 assert.ok(!h.sent[1].asset);
 assert.equal(h.s.conversation(phone).inbound.find(x=>x.id===m.id).state,'sent');
 assert.ok(h.s.conversation(phone).customer.paused);
 await tick(h,310000);assert.equal(h.sent.length,2);
 assert.equal(h.calls.length,0);
});
for(const reason of ['pause','resume','manual','staff','newer','late','disabled','stop','disconnect']){
 test('a queued correction is cancelled on '+reason,async t=>{
  const h=harness(t,{enabled:false});await pendingFix(h);h.advance(5000);
  if(reason==='manual')h.s.classifyCustomer(phone,'Purchase');
  if(reason==='pause'||reason==='resume')h.s.pause(phone,reason==='pause');
  if(reason==='staff')await h.send('Please share the serial number',phone,false,{outgoing:true});
  if(reason==='newer')await h.send('Thanks',phone,false);
  if(reason==='stop')await h.send('STOP',phone,false);
  if(reason==='disabled')h.account.enabled=false;
  if(reason==='disconnect')h.account.nativeReady=()=>false;
  const n=h.sent.length;
  await tick(h,reason==='late'?346000:285000);
  assert.equal(h.sent.length,n);await tick(h,60000);assert.equal(h.sent.length,n);
 });
}
test('a corrected reply with an unknown outcome is never retried',async t=>{
 const h=harness(t,{enabled:false});await pendingFix(h);
 let calls=0;h.account.nativeSend=async()=>{calls++;throw Error('network');};
 await tick(h,290000);await tick(h,30000);assert.equal(calls,1);
 assert.equal(h.s.conversation(phone).inbound.find(x=>x.id==='a2').state,'uncertain');
});
test('menu changes are evidence for staff only, using the menu actually offered',async t=>{
 const h=harness(t,{enabled:false});await h.send('hello',phone,false);
 h.advance(8000);const m=await h.send('4',phone,false);
 assert.equal(m.state,'sent');
 h.advance(5000);const n=await h.send('2',phone,false);
 assert.equal(n.state,'paused');
 assert.notEqual(m.intent,n.intent);assert.ok(n.intent);
 assert.equal(h.s.conversation(phone).customer.intent,m.intent);
 await tick(h,295000);assert.equal(h.sent.length,2);
});
test('a correction requires one independent affirmative request',()=>{
 for(const value of ['support','2','?','No support','thanks','If my camera is not working','I need technical support and a quote','I need technical support, I want to become a dealer']){
  assert.equal(clearRequest(value,'support'),false,value);
 }
 assert.ok(clearRequest('I want to become your dealer','distributor'));
 assert.ok(clearRequest(fault,'support'));
});

test('restart preserves the original deadline, not a new five minute window',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'correction-')),file=path.join(dir,'db.sqlite');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const h=harness(t,{file,enabled:false});await pendingFix(h);h.s.close();
 const r=harness(t,{file,enabled:false});await tick(r,299999);
 assert.equal(r.sent.length,0);await tick(r,1);assert.equal(r.sent.length,1);
 r.s.close();
 const after=harness(t,{file,enabled:false});await tick(after,301000);assert.equal(after.sent.length,0);
});
test('silence, unclear fragments, duplicate requests and deliberate manual pauses are never corrected',async t=>{
 for(const s of ['','2','Support','I want to buy cameras','I want to buy cameras and I need technical support',fault]){
  const h=harness(t,{enabled:false});await h.send('I want to buy cameras',phone,false);h.advance(12000);
  if(s===fault)h.s.pause(phone,true);
  if(s)await h.send(s,phone,false);
  await tick(h,288000);assert.equal(h.sent.length,1,s);
 }
});

test('a store lookup with an ad referral after a purchase is clarified once, without a second PDF',async t=>{
 const h=harness(t,{enabled:false}),extra={referral:{type:'ad'}};
 const m=await h.send('I want to buy cameras',phone,false,extra);
 assert.equal(m.intent,'Purchase');
 h.advance(28000);
 const lookup=await h.send('请问附近的经销商在哪里？',phone,false,extra);
 assert.equal(lookup.intent,'Local distributor inquiry');
 assert.equal(lookup.state,'paused');
 assert.equal(h.sent.length,1);
 await tick(h,272000);assert.equal(h.sent.length,2);
 assert.match(h.sent.at(-1).body,/附近的经销商/);
 assert.ok(!h.sent.at(-1).asset);
 assert.equal(h.s.conversation(phone).customer.intent,'Local distributor inquiry');
});
test('unrelated ad openers do not trigger delayed text',async t=>{
 const h=harness(t,{enabled:false});
 await h.send('I want to buy cameras',phone,false);h.advance(10000);
 await h.send('I would like to be a distributor',phone,false,{referral:{type:'ad'}});
 await tick(h,290000);assert.equal(h.sent.length,1);
});

async function supportWait(h,report='He is not online yet'){
 const initial=await h.send(fault,phone,false);
 assert.equal(initial.intent,'Support');assert.equal(initial.state,'sent');
 h.advance(60000);
 const n=await h.send(report,phone,false);
 assert.equal(n.state,'paused');assert.equal(h.sent.length,1);
 return n;
}
test('support waits from handoff, preserves the pause and suppresses repeated reports across languages',async t=>{
 const h=harness(t,{enabled:false});
 const n=await supportWait(h);
 assert.match(n.support_suggested_reply,/working hours/);
 await tick(h,239999);assert.equal(h.sent.length,1);
 await tick(h,1);assert.equal(h.sent.length,2);
 assert.match(h.sent[1].body,/working hours/);assert.ok(!h.sent[1].asset);
 const c=h.s.conversation(phone);
 assert.ok(c.customer.paused);assert.equal(c.customer.intent,'Support');
 const delivered=c.inbound.find(x=>x.id===n.id);
 assert.equal(delivered.state,'sent');assert.equal(JSON.parse(delivered.decision_trace).kind,'support_no_reply');
 h.advance(2000);assert.equal((await h.send('技术人员一直不理我',phone,false)).state,'cooldown');
 await tick(h,300000);assert.equal(h.sent.length,2);assert.equal(h.calls.length,0);
});
for(const reason of ['manual','staff','newer','stop','pause','disabled','disconnect','late','rule']){
 test('support follow-up is withheld after '+reason,async t=>{
  const serviceRules=structuredClone(rules),h=harness(t,{enabled:false,serviceRules});
  await supportWait(h);h.advance(238000);
  if(reason==='manual')h.s.classifyCustomer(phone,'Support',true);
  if(reason==='pause')h.s.pause(phone,true);
  if(reason==='staff')await h.send('Checking this now',phone,false,{outgoing:true});
  if(reason==='newer')await h.send('It works now',phone,false);
  if(reason==='stop')await h.send('STOP',phone,false);
  if(reason==='disabled')h.account.enabled=false;
  if(reason==='disconnect')h.account.nativeReady=()=>false;
  if(reason==='rule')serviceRules[3].supportFollowupEnabled=false;
  await tick(h,reason==='late'?65000:2000);await tick(h,60000);
  assert.equal(h.sent.length,1);
 });
}
test('an ambiguous offline message or an explicit operator pause yields only a draft',async t=>{
 const h=harness(t,{enabled:false});
 const n=await supportWait(h,'Not online');
 assert.match(n.support_suggested_reply,/device is offline/);
 const page=(q='')=>h.s.conversation(phone,true,[],200,{cursor:'',q}).inbound.find(x=>x.id===n.id);
 assert.equal(page().support_suggested_reply,n.support_suggested_reply);
 assert.equal(page('online').support_suggested_reply,undefined);
 await tick(h,300000);assert.equal(h.sent.length,1);
 h.s.pause(phone,true);h.advance(5000);
 const y=await h.send('He was not available',phone,false);
 assert.equal(y.state,'paused');assert.match(y.support_suggested_reply,/working hours/);await tick(h,300000);
 assert.equal(h.sent.length,1);
});
test('sales follow-ups are editable only and the suggestion goes away when staff reply',async t=>{
 const h=harness(t,{enabled:false});await h.send('I want to buy cameras',phone,false);
 h.advance(10000);const n=await h.send('¿Cuánto cuesta?',phone,false);
 assert.equal(n.state,'paused');assert.equal(n.support_suggested_reply,require('../src/followup-copy.cjs').prompts.es.purchase);
 const latest=()=>h.s.conversation(phone,true,[],200,{cursor:'',q:''}).inbound.find(x=>x.id===n.id);
 assert.equal(latest().support_suggested_reply,n.support_suggested_reply);
 await tick(h,300000);assert.equal(h.sent.length,1);
 await h.send('Happy to help',phone,false,{outgoing:true});
 assert.equal(latest().support_suggested_reply,undefined);
});


test('the queued support path uses the matching locale, never the sales reply or a PDF',async t=>{
 const reports={"en":"He is not online yet","zh":"技术人员一直不理我","es":"El técnico no está disponible","fr":"Le technicien n’est pas en ligne","pt":"O técnico não está disponível","ar":"الفني غير متاح","bn":"তিনি এখনও অনলাইনে নেই","ne":"प्राविधिक उपलब्ध हुनुहुन्न","ms":"Juruteknik tak angkat telefon","id":"Teknisi belum online","vi":"Kỹ thuật viên chưa trả lời tôi"};
 const copy=require('../src/sales-templates.js').supportFollowupReplies;
 for(const [lang,message] of Object.entries(reports)){
  const h=harness(t,{enabled:false});
  const n=await supportWait(h,message);
  assert.equal(n.support_suggested_reply,copy[lang],lang);
  await tick(h,240000);
  assert.equal(h.sent.length,2,lang);
  assert.equal(h.sent[1].body,copy[lang],lang);
  assert.ok(!h.sent[1].asset);
  assert.equal(h.s.conversation(phone).customer.intent,'Support');
  assert.equal(h.calls.length,0);
 }
});


const burstScenarios={
 en:["He is not online yet","This is urgent","My camera is still offline","They replied. It works now","How much is the camera?"],
 zh:["技术人员一直不理我","客户还在等我","摄像头还是连不上","已经回复了，问题解决了","我想买摄像头"],
 es:["El técnico no está disponible","Mi cliente está esperando","La cámara no se conecta","Ya lo solucioné","Quiero comprar cámaras"],
 fr:["Le technicien n’est pas en ligne","Mon client attend","Ma caméra ne fonctionne toujours pas","Le problème est résolu","Combien ça coûte ?"],
 pt:["O técnico não está disponível","Meu cliente está esperando","A câmera continua offline","Já foi resolvido","Quero comprar câmeras"],
 ar:["الفني غير متاح","العميل ينتظرني","الكاميرا لا تعمل","تم حل المشكلة","كم السعر؟"],
 bn:["তিনি এখনও অনলাইনে নেই","খুব জরুরি","ক্যামেরা কাজ করছে না","সমস্যা সমাধান হয়েছে","দাম কত?"],
 ne:["प्राविधिक उपलब्ध हुनुहुन्न","धेरै जरुरी छ","क्यामेरा अझै अफलाइन छ","समस्या समाधान भयो","कति पर्छ?"],
 ms:["Juruteknik tak angkat telefon","Pelanggan saya sedang menunggu","Kamera saya tidak berfungsi","Masalah sudah selesai","Berapa harga?"],
 id:["Teknisi belum online","Saya tidak punya banyak waktu","Kamera saya tidak bisa terhubung","Masalah sudah selesai","Harganya berapa?"],
 vi:["Kỹ thuật viên chưa trả lời tôi","Tôi không có nhiều thời gian","Camera vẫn không kết nối được","Đã giải quyết xong","Giá bao nhiêu?"]
};
const supportCopy=require('../src/sales-templates.js').supportFollowupReplies;
const photo=(caption='')=>({attachment:{kind:'image',mime:'image/jpeg',caption}});
for(const [locale,[report,rush,detail,solved,sale]] of Object.entries(burstScenarios)){
 test('unanswered support survives urgency, detail, a model and an album in '+locale,async t=>{
  const h=harness(t,{enabled:false});
  const first=await supportWait(h,report);
  for(const [body,extra,why] of [[rush,{},'support_urgency'],[detail,{},'symptom'],['JVS-N47-AOR',{},'model_detail'],['',photo(),'support_photo'],['',photo(detail),'support_photo']]){
   h.advance(5000);
   const d=await h.send(body,phone,false,extra);
   assert.equal(d.state,'paused');assert.equal(d.intent,'Support',body);
   assert.equal(JSON.parse(d.decision_trace).context,why,body);
  }
  await tick(h,214999);assert.equal(h.sent.length,1);
  await tick(h,1);assert.equal(h.sent.length,2);
  assert.equal(h.sent[1].body,supportCopy[locale]);assert.ok(!h.sent[1].asset);
  const c=h.s.conversation(phone);
  assert.equal(c.inbound.find(x=>x.id===first.id).state,'sent');
  assert.equal(c.inbound.filter(x=>x.state==='sent').length,2);
  assert.equal(c.customer.intent,'Support');assert.ok(c.customer.paused);
  h.advance(1000);assert.equal((await h.send('No reply yet',phone,false)).state,'cooldown');
  await tick(h,300000);assert.equal(h.sent.length,2);assert.equal(h.calls.length,0);
 });
 test('resolved or switched support remains cancelled even after a new image in '+locale,async t=>{
  for(const changed of [solved,sale]){
   const h=harness(t,{enabled:false});await supportWait(h,report);
   h.advance(8000);await h.send(rush,phone,false);
   h.advance(1000);await h.send(changed,phone,false);
   h.advance(1000);await h.send('',phone,false,photo());
   await tick(h,230000);assert.equal(h.sent.length,1,changed);
  }
 });
}
test('same batch and timestamp only produce one supported follow-up, in the last explicit complaint language',async t=>{
 const h=harness(t,{enabled:false});await h.send(fault,phone,false);
 h.advance(10000);
 h.s.enqueue(['No reply yet','技术员没回复','客户还在等我','JVS-X123'].map((text,i)=>({id:'batch'+i,from:phone,name:'Demo',timestamp:1800000010000,text})));
 await tick(h,0);await tick(h,289999);assert.equal(h.sent.length,1);
 await tick(h,1);assert.equal(h.sent.length,2);assert.equal(h.sent[1].body,supportCopy.zh);
});
test('the latest human or device reply always wins and follow-up details cannot initiate a report',async t=>{
 for(const mode of ['no report','staff','manual','optout','ad','missing','voice','unrecognized','caption','silent history','mixed','other customer']){
  const h=harness(t,{enabled:false});
  if(mode==='no report'){await h.send(fault,phone,false);h.advance(60000);}
  else await supportWait(h);
  h.advance(20000);await h.send('My client is waiting',phone,false);
  h.advance(200000);
  if(mode==='staff')await h.send('I can help now',phone,false,{outgoing:true});
  if(mode==='manual')h.s.pause(phone,true);
  if(mode==='optout')await h.send('STOP',phone,false);
  if(mode==='ad')await h.send('Urgent',phone,false,{referral:{type:'ad'}});
  if(mode==='missing')await h.send('',phone,false);
  if(mode==='voice')await h.send('',phone,false,{attachment:{kind:'audio',mime:'audio/ogg'}});
  if(mode==='unrecognized')await h.send('Something else',phone,false);
  if(mode==='caption')await h.send('',phone,false,photo('It works now'));
  if(mode==='silent history')await h.send('My camera is still offline',phone,true);
  if(mode==='mixed')await h.send('Still offline, can you give me the price?',phone,false);
  if(mode==='other customer')await h.send('It works now',other,true);
  h.advance(10000);await h.send('',phone,false,photo());
  await tick(h,10000);await tick(h,310000);
  assert.equal(h.sent.length,mode==='other customer'?2:1,mode);
 }
});
test('later support details survive restarts without a new deadline or an extra reply',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'support-burst-')),file=path.join(dir,'db.sqlite');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const h=harness(t,{file,enabled:false});await supportWait(h);
 h.advance(51000);await h.send("I'm with a client so I don't have much time",phone,false);h.s.close();
 const r=harness(t,{file,enabled:false});await tick(r,299999);assert.equal(r.sent.length,0);
 await tick(r,1);assert.equal(r.sent.length,1);assert.equal(r.sent[0].body,supportCopy.en);
 r.s.close();const after=harness(t,{file,enabled:false});await tick(after,301000);assert.equal(after.sent.length,0);
});

const partnershipBrief='Please send distributor requirements. What is the technical support policy?';
async function initialBrief(h){
 await h.send('We plan to distribute your cameras.',phone,false);
 h.advance(2000);return h.send(partnershipBrief,phone,false);
}
test('an intact partnership brief takes the direct route without needing correction',async t=>{
 const h=harness(t,{enabled:false});
 const m=await h.send('We plan to distribute your cameras. '+partnershipBrief,phone,false);
 assert.equal(m.intent,'Distributor');await tick(h,300000);assert.equal(h.sent.length,1);
});
test('an independent purpose check can correct a confirmed first answer without another inbound or a fabricated customer turn',async t=>{
 const h=harness(t,{enabled:false});
 const original=await initialBrief(h);
 assert.equal(original.intent,'Support');
 assert.equal(JSON.parse(original.decision_trace).firstReview.target,'Distributor');
 await tick(h,299999);assert.equal(h.sent.length,2);
 await tick(h,1);assert.equal(h.sent.length,3);
 const {customer,inbound,outgoing}=h.s.conversation(phone);
 assert.equal(customer.intent,'Distributor');assert.equal(customer.paused,1);
 assert.equal(inbound.length,2);assert.equal(inbound[0].reply,original.reply);assert.equal(inbound[0].remote_id,original.remote_id);
 assert.equal(outgoing[0].state,'review_sent');assert.equal(customer.pending_manual,1);
 assert.equal(h.sent[2].asset,undefined);assert.match(h.sent[2].body,/distributing/i);
 await tick(h,300000);assert.equal(h.sent.length,3);assert.equal(h.calls.length,0);
});
test('new text, staff, locks, opt-out, expired deadlines and an explicit human pause cancel first-turn review',async t=>{
 for(const kind of ['staff','new','lock','stop','expired','pause']){
  const h=harness(t,{enabled:false});await initialBrief(h);h.advance(5000);
  if(kind==='staff')await h.send('I will follow this up',phone,false,{outgoing:true});
  if(kind==='new')await h.send('Thanks',phone,false);
  if(kind==='stop')await h.send('stop',phone,false);
  if(kind==='lock')h.s.classifyCustomer(phone,'Purchase',true);
  if(kind==='pause')h.s.pause(phone,true);
  await tick(h,kind==='expired'?360000:295000);assert.equal(h.sent.length,2,kind);
 }
});
test('an uncertain first correction never rewrites the original or retries after a restart',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'first-review-')),file=path.join(dir,'db.sqlite');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const h=harness(t,{file,enabled:false}),original=await initialBrief(h);h.s.close();
 const r=harness(t,{file,enabled:false});let attempts=0;r.account.nativeSend=async()=>{attempts++;return {ok:true};};
 await tick(r,302000);await tick(r,1000);assert.equal(attempts,1);
 const c=r.s.conversation(phone);assert.equal(c.inbound[0].reply,original.reply);assert.equal(c.customer.intent,original.intent);
 assert.equal(c.outgoing[0].state,'review_uncertain');r.s.close();
 const after=harness(t,{file,enabled:false});await tick(after,312000);assert.equal(after.sent.length,0);
});
test('a separated technician subject can qualify an ambiguous status, not a device or an old subject',async t=>{
 for(const [who,delay,expected] of [['The technician',3000,2],['My camera',3000,1],['The technician',31000,1],['Support',4000,1]]){
  const h=harness(t,{enabled:false});await h.send('I need technical support',phone,false);h.advance(5000);
  await h.send(who,phone,false);h.advance(delay);await h.send('Not online',phone,false);
  await tick(h,295000-delay);assert.equal(h.sent.length,expected,who+delay);
  if(expected===2)assert.match(h.sent[1].body,/working hours/);
 }
});
test('oversize videos skip speech and blank translation, draft only while latest; captions can still be classified',async t=>{
 const h=harness(t,{enabled:false}),attachment={kind:'video',mime:'video/mp4',size:16*1024*1024+1,unavailable:true};
 const initial=await h.send('',phone,false,{attachment});
 assert.equal(initial.state,'failed');assert.match(initial.error,/16 MiB/);assert.equal(initial.translation_state,'');
 assert.match(initial.support_suggested_reply,/shorter clip/);
 assert.equal(h.sent.length,0);h.advance(8000);await h.send('I want to become a distributor',phone,false);
 assert.equal(h.s.conversation(phone).inbound.find(x=>x.id===initial.id).support_suggested_reply,undefined);
 const captioned=await h.send('',other,false,{attachment:{...attachment,caption:'My camera is not working'}});
 assert.equal(captioned.intent,'Support');
});
