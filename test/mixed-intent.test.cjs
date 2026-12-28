'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SAMPLES}=require('../src/cloud-intent.cjs');
const {simulate,previewIntent}=require('../src/reception-tools.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const settings={enabled:true,priority:'ai',key:'test'};
const rules=['Purchase','Support'].map((intent,i)=>({
 id:intent,intent,mode:'contains',receptionMode:'quick',priority:10,
 keywords:i?['support','password','warranty']:['price','buy','quote'],handoff:true,reply:intent,completion:intent
}));
const mixed='新园区需要网络摄像机和售后服务。外壳防水，需具备夜视和移动抓拍功能。请提供报价和交期。';
const project='项目采购询价 60 台摄像机，需支持设置管理员密码。请提供报价和质保条款。';
const labels=Object.keys(SAMPLES);
const samples=new Map(Object.entries(SAMPLES).flatMap(([role,list])=>list.map(text=>[text,role])));
function provider(...roles){
 const batches=[];
 const fetchImpl=async(url,opts)=>{
  const {input}=JSON.parse(opts.body);batches.push(input);
  return Response.json({data:input.map((text,index)=>{
   const role=samples.get(text)??roles[index]??roles[0];
   const dimension=role==='unclear'?99:labels.indexOf(role);
   return {index,embedding:Array.from({length:1024},(_,j)=>Number(j===dimension))};
  })});
 };
 return {batches,fetchImpl};
}
test('mixed service terms can be corrected by the redacted request excerpt in the same embedding batch',async()=>{
 const text=mixed+'账号: demo123，密码: xYz123。请联系 staff@example.com。';
 const mock=provider('unclear','purchase');
 assert.equal(simulate(rules,[text])[0].intent,'Support');
 const preview=await previewIntent(rules,text,settings,mock);
 assert.equal(preview.semanticState,'matched');assert.equal(preview.turn.intent,'Purchase');
 assert.equal(preview.turn.reason.from,'Support');assert.equal(preview.turn.fields[0].value,text);
 const inputs=mock.batches.at(-1);assert.equal(inputs.length,2);
 assert.match(inputs[0],/外壳防水/);assert.doesNotMatch(inputs[1],/外壳防水/);assert.match(inputs[1],/报价和交期/);
 assert.doesNotMatch(JSON.stringify(inputs),/demo123|xYz123|staff@example/);
 const count=mock.batches.length;
 await previewIntent(rules,mixed,settings,mock);assert.equal(mock.batches.length,count+1);
});
test('disagreement, unavailable provider and uncertain matches leave the local choice intact',async()=>{
 for(const mock of [provider('support','purchase'),provider('unclear'),{fetchImpl:async()=>new Response(null,{status:503})}]){
  const value=await previewIntent(rules,mixed,settings,mock);
  assert.equal(value.semanticState,'unresolved');assert.equal(value.turn.intent,'Support');
 }
});
test('recovery, existing faults, local-first and sales exclusions cannot be overridden',async()=>{
 const mock=provider('purchase');
 for(const text of ['我买的设备忘记密码了，请提供技术支持和维修报价。','I need technical support for my broken camera. What is the repair price?']){
  assert.equal((await previewIntent(rules,text,settings,mock)).turn.intent,'Support');
 }
 assert.equal((await previewIntent(rules,mixed,{...settings,priority:'local'},mock)).turn.intent,'Support');
 assert.equal((await previewIntent(rules,mixed,{enabled:false,priority:'ai'},mock)).turn.intent,'Support');
 assert.equal((await previewIntent([{...rules[0],exclusions:['园区']},rules[1]],mixed,settings,mock)).turn.intent,'Support');
 assert.equal(mock.batches.length,0);
});
test('smart recognition can compare a protected project without changing its sales plan',async()=>{
 for(const role of ['purchase','support']){
  const result=await previewIntent(rules,project,settings,provider(role));
  assert.equal(result.semantic.intent,role);
  assert.equal(result.semanticState,role==='purchase'?'confirmed':'protected');
  assert.equal(result.turn.reason.kind,'project');assert.equal(result.turn.intent,'Purchase');
 }
});
test('live AI-first intake corrects generic support once and skips protected projects and paused chats',async()=>{
 const mock=provider('purchase'),sent=[],clock=1800000000000;
 const account={enabled:true,kind:'native',phone:'12345',nativeReady:()=>true,nativeSend:async(to,text)=>{sent.push(text);return {ok:true,id:'out'+sent.length};}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>account,getRules:()=>rules,getIntentRecognition:()=>settings,intentFetchImpl:mock.fetchImpl});
 const send=async(id,from,text)=>{
  s.enqueue([{id,from,text,name:'Customer',timestamp:clock}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(s.idle());return s.conversation(from).inbound.find(row=>row.id===id);
 };
 try{
  const phone='123456789';
  const trace=JSON.parse((await send('a',phone,'We need cameras with technical support. Outdoor use. Please send a quotation.')).decision_trace);
  assert.equal(trace.kind,'cloud_intent');assert.equal(trace.intent,'Purchase');assert.equal(trace.from,'Support');
  assert.equal(trace.semantic.intent,'purchase');assert.equal(trace.semantic.score,1);
  const count=mock.batches.length;assert.ok(count>0);
  assert.equal((await send('b',phone,mixed)).state,'paused');
  assert.equal(JSON.parse((await send('c','123456780',project)).decision_trace).kind,'project');
  assert.equal(mock.batches.length,count);assert.deepEqual(sent,['Purchase','Purchase']);
 }finally{s.close();}
});

const adRules=require('../src/sales-templates.js').updateQuickSales(['Purchase','Distributor','Support'].map((intent,i)=>({
 id:intent,intent,mode:'contains',priority:10,keywords:[['buy','price'],['distributor'],['password']][i],reply:'Reply',handoff:true
})));
const brief='I wish to represent your brand throughout my region';
test('ad simulator compares only the unresolved answer, preserving local choices and privacy',async()=>{
 const {simulateConversation}=require('../src/reception-tools.cjs');
 const mock=provider('distributor'),opts={advertisement:true,phone:'123456789',compareAI:true,...mock};
 for(const message of ['Hi','Yes','Sure','3','I am interested','Ok','Ok thanks','Im not interested to be a disitributor','I do not want to be a distibutor','2','Im interested to be a disitributor','I forgot my password','For project contract','STOP']){
  const local=await simulateConversation(adRules,['Hi',message],settings,opts);
  assert.equal(local.comparison.semanticState,'advertisement',message);
 }
 assert.equal(mock.batches.length,0);
 const input=['Hi','Yes',brief+' demo@example.com','Private follow-up'];
 const local=await simulateConversation(adRules,input,settings,{...opts,compareAI:false});
 assert.equal(local.turns[2].reason.kind,'ad_wait');assert.equal(mock.batches.length,0);
 const result=await simulateConversation(adRules,input,settings,opts);
 assert.equal(result.comparison.turn,3);assert.equal(result.comparison.semanticState,'matched');
 assert.equal(result.turns[2].intent,'Distributor');assert.equal(result.turns[2].reason.kind,'cloud_intent');
 assert.equal(result.turns[2].reply,simulate(adRules,['Hi','2'],{advertisement:true})[1].reply);
 assert.deepEqual(mock.batches.at(-1),[brief+' [email]']);
 assert.doesNotMatch(JSON.stringify(mock.batches),/123456789|demo@example|Private follow-up/);
 const restricted=adRules.map(r=>r.intent==='Distributor'?{...r,exclusions:['brand']}:r);
 const skipped=await simulateConversation(restricted,input,settings,opts);
 assert.equal(skipped.comparison.semanticState,'ad_handoff');
 assert.equal(skipped.turns[2].mediaId,'');
});

async function menuIntake(t,fetchImpl,config=settings,entry="ad"){
 const sent=[],clock=1800000000000,phone='123456789';
 const account={enabled:true,kind:'native',phone:'12345',nativeSend:async(to,text,asset)=>{
  sent.push({text,asset});return {ok:true,id:'out'+sent.length};
 }};
 let active=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>account,getRules:()=>active,getIntentRecognition:()=>config,intentFetchImpl:fetchImpl});
 t.after(()=>s.close());
 const doc=s.media.add('Catalogue.pdf','application/pdf',Buffer.from('%PDF-1.4'));
 active=adRules.map(r=>r.intent==='Support'?r:{...r,completionMediaId:doc.id});
 const send=async(id,text,ad=false)=>{
  s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock,attachment:id==='start'&&entry==='image'?{kind:'image',mime:'image/jpeg'}:undefined,referral:ad?{type:'ad'}:undefined}]);
  for(let i=0;i<120&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(s.idle());return s.conversation(phone).inbound.find(row=>row.id===id);
 };
 assert.equal(JSON.parse((await send('start',entry==='image'?'':'Hi',entry==='ad')).decision_trace).kind,entry==='ad'?'ad_choice':entry==='image'?'image':'directory');
 return {s,sent,send,phone};
}
test('live ad menu consults BGE only for unresolved text, even with repeated ad metadata',async t=>{
 for(const [intent,priority] of [['Distributor','local'],['Purchase','ai']]){
  const mock=provider(intent.toLowerCase()),{s,send,sent,phone}=await menuIntake(t,mock.fetchImpl,{...settings,priority});
  await send('yes','Yes');await send('invalid','9');
  assert.equal(mock.batches.length,0);assert.equal(sent.length,1);
  const message=intent==='Distributor'?brief:'Our shop requires your merchandise for a new site';
  const row=await send('question',message,intent==='Purchase');
  const trace=JSON.parse(row.decision_trace);assert.equal(trace.kind,'cloud_intent');
  assert.equal(trace.semantic.intent,intent.toLowerCase());assert.equal(trace.semantic.score,1);
  assert.equal(row.state,'sent');assert.equal(s.contactRow(phone).intent,intent);
  assert.equal(sent.length,2);assert.equal(sent[1].asset.name,'Catalogue.pdf');
  assert.equal(sent[1].text,simulate(adRules,['Hi',intent==='Purchase'?'1':'2'],{advertisement:true})[1].reply);
  assert.deepEqual(mock.batches.at(-1),[message]);
  assert.deepEqual(s.pendingSummary(),{pending:1,pendingGroups:{sales:1,technical:0,other:0}});
 }
});
test('uncertain, non-sales and unavailable ad model acknowledge once and hand off without a PDF',async t=>{
 for(const role of ['unclear','support','error']){
  const fetchImpl=role==='error'?async()=>new Response('{}',{status:429}):provider(role).fetchImpl;
  const {s,send,sent,phone}=await menuIntake(t,fetchImpl);
  const row=await send('question',brief);
  assert.equal(JSON.parse(row.decision_trace).kind,'ad_handoff');
  assert.equal(s.contactRow(phone).paused,1);assert.equal(row.state,'sent');
  assert.equal((await send('more','Another question')).state,'paused');
  assert.equal(sent.length,2);assert.ok(!sent[1].asset);assert.match(sent[1].text,/get back to you/);
  assert.equal(s.pendingSummary().pendingGroups[role==='support'?'technical':'other'],1);
 }
});
test('ad review respects opt-in and cancels a pending reply after takeover',async t=>{
 const mock=provider('distributor'),off=await menuIntake(t,mock.fetchImpl,{enabled:false});
 assert.equal((await off.send('question',brief)).state,'unmatched');
 assert.equal(mock.batches.length,0);assert.equal(off.sent.length,1);
 const live=await menuIntake(t,async(url,opts)=>{
  if(JSON.parse(opts.body).input.includes(brief))live.s.pause(live.phone,true);
  return mock.fetchImpl(url,opts);
 });
 assert.equal((await live.send('question',brief)).state,'paused');
 assert.equal(live.sent.length,1);
});
const fault='بعد إعادة التشغيل ما زال الجهاز لا يظهر في التطبيق';
test('ordinary and image menus use redacted free text for support and close numeric selection',async t=>{
 for(const entry of ['ordinary','image']){
  const mock=provider('support'),{s,send,sent,phone}=await menuIntake(t,mock.fetchImpl,settings,entry);
  await send('number','01700000000');
  await send('ack','Ok');
  assert.equal(mock.batches.length,0);
  const row=await send('issue',fault+' ٠١٧٠٠٠٠٠٠٠٠');
  assert.deepEqual(mock.batches.at(-1),[fault+' [number]']);
  assert.equal(JSON.parse(row.decision_trace).kind,'cloud_intent');
  assert.equal(s.contactRow(phone).intent,'Support');
  assert.equal((await send('digit','2')).state,'paused');
  assert.equal(sent.length,2);assert.ok(!sent[1].asset);
 }
});
test('ordinary menu keeps numeric selections and keyword hits local even in AI-first mode',async t=>{
 for(const answer of ['2','distributor']){
  const mock=provider('support'),{send}=await menuIntake(t,mock.fetchImpl,settings,'ordinary');
  assert.equal((await send('answer',answer)).intent,'Distributor');
  assert.equal(mock.batches.length,0);
 }
});
test('ambiguous or unavailable ordinary review closes menu without sales attachment',async t=>{
 for(const fetchImpl of [provider('unclear').fetchImpl,async()=>new Response('{}',{status:429})]){
  const {send,sent}=await menuIntake(t,fetchImpl,{...settings,priority:'local'},'ordinary');
  const row=await send('issue','Después de reiniciar sigue sin aparecer en la aplicación');
  assert.equal(JSON.parse(row.decision_trace).kind,'menu_handoff');
  assert.equal((await send('more','3')).state,'paused');
  assert.equal(sent.length,2);assert.ok(!sent[1].asset);
 }
});
test('ordinary simulator only resolves available choices and skips non-requests',async()=>{
 const {simulateConversation}=require('../src/reception-tools.cjs');
 for(const hidden of [false,true]){
  const mock=provider('support');
  const result=await simulateConversation(adRules.map(r=>hidden&&r.intent==='Support'?{...r,menu:false}:r),
   ['Hi','Ok','01700000000','फेरि सुरु गरेपछि पनि एपमा देखिँदैन','2'],settings,{compareAI:true,...mock});
  assert.equal(result.comparison.turn,4);
  assert.equal(result.comparison.semanticState,hidden?'menu_handoff':'matched');
  assert.equal(result.turns[4].state,'paused');
  assert.ok(!result.turns[3].mediaId);
 }
});
