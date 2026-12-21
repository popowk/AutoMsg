'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,validateRules,explicitRequestRole}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs');
const {simulate,previewIntent}=require('../src/reception-tools.cjs');
const {updateQuickSales,quickSalesReply,supportReplies}=require('../src/sales-templates.js');
const {createReception}=require('../src/whatsapp.cjs');
const pdf='11111111-1111-4111-8111-111111111111';
const brief='项目采购询价｜120 台室外网络摄像机。需支持设置 FTP、NTP 和管理员密码，支持导入导出配置。请提供样机价格、交期、质保和售后服务条款。如需定制，请单列开发费。';
const base=[
 ['Purchase',['buy','quote']],['OEM/ODM',['oem','odm']],['Distributor',['dealer']],
 ['Support',['password','warranty','support','reset','broken']]
].map(([intent,keywords])=>({id:intent,intent,mode:'contains',keywords,priority:intent==='Support'?50:10,reply:intent==='Support'?supportReplies.en:'Reply',handoff:true,completionMediaId:intent==='Purchase'?pdf:''}));
const rules=validateRules(updateQuickSales(base)),opts={first:true,account:'12345'};
test('a product specification is not a request for password recovery',()=>{
 assert.equal(explicitRequestRole('要求支持设置管理员密码'),'');
 for(const message of ['设备有 2MP 摄像头，要求每 60 秒抓拍一次，请报价','不要采购 20 台摄像机','I do not want to purchase 35 cameras','请提供 20 台摄像机的维修报价']){
  assert.notEqual(explicitRequestRole(message),'purchase',message);
 }
});
test('unstructured project quotes preserve the brief, sales copy and configured attachment even with AI priority',async()=>{
 for(const [message,lang] of [
  [brief,'zh'],
  ['计划采购 40 台网络摄像机，应支持重置管理员密码。','zh'],
  ['Please quote 20 IP cameras that support password reset and video export.','en'],
  ['请报 ３０ 台摄像头的单价，必须能设置管理员密码。','zh'],
  ['RFQ for 45 outdoor IP cameras with admin password configuration, ONVIF support and warranty terms.','en']]){
  const {turn,semanticState}=await previewIntent(rules,message,{priority:'ai',enabled:true},{fetchImpl:()=>assert.fail('unexpected network')});
  assert.equal(semanticState,'local');assert.equal(turn.intent,'Purchase');assert.equal(turn.reason.kind,'project');
  assert.equal(turn.reply,quickSalesReply(lang));assert.equal(turn.mediaId,pdf);
  assert.deepEqual(turn.fields,[{field:'Customer requirements',value:message}]);
 }
});
test('real recovery, equipment faults, branding and dealer requests keep their own routes',()=>{
 for(const [message,intent] of [
  ['采购询价 30 台摄像机，须支持重置管理员密码。另有样机忘记密码，请帮忙。','Support'],
  ['之前采购了 120 台摄像头，忘记管理员密码，请帮忙重置。','Support'],
  ['项目采购询价 120 台摄像头，但样机无法登录，请帮我处理。','Support'],
  ['我们购买的 20 台摄像机坏了，需要维修，请报价。','Support'],
  ['Please quote 35 cameras. I forgot the admin password for my NVR.','Support'],
  ['采购询价 50 台摄像机，要求贴牌并印自有品牌。','OEM/ODM'],
  ['I want to become your distributor. Please quote 30 cameras.','Distributor']
 ]){
  const [turn]=simulate(rules,[message]);assert.equal(turn.intent,intent,message);
  if(intent==='Support')assert.equal(turn.mediaId,'');
 }
});
test('standard sales accepts a project brief but purchase exclusions and disabled rules are honored',()=>{
 const purchase={...base[0],completion:'Received',steps:[{field:'Product',type:'text',question:'Product?'},{field:'Quantity',type:'number',question:'Quantity?'}]};
 const result=routeIntent(compileRules(validateRules([purchase,base.at(-1)])),brief,opts);
 assert.equal(result.reason.kind,'project');assert.equal(result.plan.handoff,true);
 assert.deepEqual(result.plan.fields,[{field:'Project brief',value:brief}]);
 for(const override of [{enabled:false},{exclusions:['FTP']},{schedule:{mode:'inside',days:[1],zone:'UTC',start:'07:00',end:'08:00'}}]){
  const [turn]=simulate([{...rules[0],...override},rules.at(-1)],[brief],{clock:1800000000000,semantic:{intent:'support'},preferSemantic:true});
  assert.ok(!['Support','Purchase'].includes(turn.intent));assert.ok(!turn.mediaId);
 }
});
test('live queue records a sales project once and respects the subsequent handoff',async()=>{
 const calls=[],phone='123456789',clock=1800000000000;
 const local=rules.map(rule=>({...rule,completionMediaId:''}));
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,version:'v25.0',phone:opts.account,token:'test'}),getRules:()=>local,fetchImpl:async(url,opt)=>{
  calls.push(JSON.parse(opt.body).text.body);return {ok:true,json:async()=>({messages:[{id:'out'+calls.length}]})};
 }});
 const send=async id=>{
  s.enqueue([{id,from:phone,name:'Customer',text:brief,timestamp:clock}]);
  for(let i=0;i<60&&!s.idle();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(s.idle());return s.conversation(phone).inbound.find(m=>m.id===id);
 };
 try{
  const first=await send('first');assert.equal(first.state,'sent');assert.equal(JSON.parse(first.decision_trace).kind,'project');
  assert.equal(s.conversation(phone).customer.intent,'Purchase');assert.equal((await send('again')).state,'paused');
  assert.deepEqual(calls,[quickSalesReply('zh')]);
 }finally{s.close();}
});
