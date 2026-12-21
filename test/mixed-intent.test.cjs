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
