'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {stepsFor,templateLocales,simplifyRules,migrateSalesConfig,templateLocaleCopy}=require('../src/sales-templates.js');
const {compileRules,validateRules}=require('../src/rules.cjs'),{routeIntent}=require('../src/intent-menu.cjs');
const clock=1800000000000,account='12345',doc='11111111-1111-4111-8111-111111111111';
const legacy=(intent,fields)=>({id:intent,intent,mode:'contains',priority:10,keywords:intent==='Purchase'?['buy','price']:intent==='Distributor'?['distributor']:['catalog'],reply:'Thank you for contacting us.',completion:'Thank you. Our team will follow up.',handoff:true,steps:fields.map(field=>({field,type:field==='Quantity'?'number':'text',question:field+'?'})),completionMediaId:doc});
test('legacy standard sales rules migrate without changing custom flows or their attachments',()=>{
 const purchase=legacy('Purchase',['Product','Quantity','Country']),distributor=legacy('Distributor',['Company','Country']),catalog={...legacy('Catalog',[]),reply:purchase.completion,mediaId:doc,completionMediaId:''};
 const custom={...purchase,id:'custom',steps:[{field:'Product',question:'Custom question?',type:'text'}]};
 const input=validateRules([purchase,distributor,catalog,custom]),next=simplifyRules(input);
 assert.deepEqual(next[0].steps.map(x=>x.field),['Product','Quantity']);assert.match(next[0].steps[0].question,/quantity/);assert.equal(next[0].completionMediaId,doc);
 assert.deepEqual(next[1].steps.map(x=>x.field),['Distribution request']);assert.equal(next[1].completionMediaId,doc);
 assert.equal(next[2].mediaId,'');assert.equal(next[2].completionMediaId,'');assert.equal(next[3],input[3]);
 assert.equal(simplifyRules(next),next);
 assert.doesNotThrow(()=>validateRules(next));
 const config={rules:[],accounts:[{phone:account,rules:input}]};assert.equal(migrateSalesConfig(config).accounts[0].rules[0].steps.length,2);
});
test('one combined sales question then PDF, no company or country question and no directory attachment',()=>{
 const rules=validateRules(simplifyRules([legacy('Purchase',['Product','Quantity','Country']),legacy('Distributor',['Company','Country','Sales channel']),{...legacy('Catalog',[]),reply:'Thank you. Our team will follow up.',mediaId:doc,completionMediaId:''}]));
 const matcher=compileRules(rules),opts={clock,account,first:true};
 const p=routeIntent(matcher,'I want to buy',opts);assert.match(p.plan.reply,/products.*quantity/i);assert.equal(p.plan.mediaId,'');
 const answer=routeIntent(matcher,'Solar CCTV 20 pcs',{...opts,state:p.plan.state});assert.equal(answer.plan.done,true);assert.equal(answer.plan.mediaId,doc);assert.equal(answer.plan.handoff,true);
 assert.deepEqual(answer.plan.fields,[{field:'Product',value:'Solar CCTV'},{field:'Quantity',value:'20'}]);
 const direct=routeIntent(matcher,'Solar CCTV 20 pcs',opts);assert.equal(direct.plan.mediaId,doc);assert.equal(direct.plan.done,true);
 const d=routeIntent(matcher,'I want to be a distributor',opts);assert.match(d.plan.reply,/cooperation/i);assert.doesNotMatch(d.plan.reply,/company name|country/i);
 const done=routeIntent(matcher,'Solar cameras for local dealers',{...opts,state:d.plan.state});assert.equal(done.plan.done,true);assert.equal(done.plan.mediaId,doc);
 const c=routeIntent(matcher,'catalog',opts);assert.equal(c.rule.intent,'Purchase');assert.equal(c.plan.mediaId,'');
 assert.equal(routeIntent(matcher,'Hello',opts).plan.mediaId,'');
});

test('quick sales handles explicit OEM, design licensing and password requests without asking redundant questions',()=>{
 const {updateQuickSales,quickSalesReply,supportReplies}=require('../src/sales-templates.js');
 const roles=[['Purchase',['buy','purchase','price','quotation']],['Distributor',['distributor','dealer','reseller']],['OEM/ODM',['OEM','ODM','private label','custom logo']],['Catalog',['catalog','brochure','datasheet']],['Support',['support','password','reset','warranty','broken']]];
 const rules=validateRules(updateQuickSales(roles.map(([intent,keywords])=>({id:intent,intent,mode:'contains',priority:10,keywords,reply:intent==='Support'?supportReplies.en:'Old reply',steps:[],completionMediaId:intent==='Purchase'?doc:'',completion:'Old completion',handoff:true}))));
 const matcher=compileRules(rules),opts={clock,account,first:true};
 for(const [message,intent,lang] of [
  ['Hello, I am looking for a professional CCTV manufacturer for long-term OEM/ODM cooperation. ONVIF support, custom logo and packaging. Please send factory prices, product catalog, MOQ and warranty terms.','OEM/ODM','en'],
  ['Dear technical support,\nI have forgotten the password for my XVR recorder.\nPlease help me generate a temporary password.','Support','en'],
  ['您好，我们有沙特 SMT 产线项目，他们**不采购整板**，需要成熟平台的设计授权和工艺转移。','OEM/ODM','zh'],
  ['Hello, I lost the password of my NVR. Please send me a temporary password.','Support','en'],
  ['আমি কিভাবে এডমিন পাসওয়ার্ড বের করতে পারবো','Support','bn'],
  ['I want to become your distributor. Please send prices and catalog.','Distributor','en']
 ]){
  const result=routeIntent(matcher,message,opts);
  assert.equal(result.rule.intent,intent,message);
  assert.equal(result.plan.reply,intent==='Support'?supportReplies[lang]:quickSalesReply(lang,intent==='Distributor'),message);
  assert.equal(result.plan.done,true);assert.equal(result.plan.handoff,true);assert.equal(result.plan.state,null);
  if(intent==='Support')assert.equal(result.plan.mediaId,'');
 }
 assert.equal(matcher.decide('不采购整板',clock).match,null);
 assert.notEqual(matcher.decide('ONVIF support',clock).match?.intent,'Support');
 assert.notEqual(matcher.decide('warranty terms and factory price',clock).match?.intent,'Support');
 const ad=routeIntent(matcher,'Hello',{...opts,advertisement:true});
 assert.match(ad.plan.reply,/1\. Purchase\n2\. Become distributor\/dealer/);
 assert.equal(ad.plan.mediaId,'');
 for(const choice of ['1','2']){
  const selected=routeIntent(matcher,choice,{...opts,state:ad.plan.state,first:false});
  assert.equal(selected.plan.reply,quickSalesReply('en',true));
  assert.equal(selected.plan.mediaId,doc);assert.equal(selected.plan.done,true);assert.equal(selected.plan.handoff,true);
  assert.equal(require('../src/intent-menu.cjs').postAttachmentState(selected.rule,selected.plan,account,'en',clock),null);
 }
 const direct=routeIntent(matcher,'I want to buy',{...opts,advertisement:true});
 assert.equal(direct.plan.reply,quickSalesReply('en',true));assert.equal(direct.plan.mediaId,doc);
 const custom=validateRules([{...rules[0],receptionMode:'flow',reply:'Custom question',steps:[]}]);
 assert.equal(updateQuickSales(custom),custom);
 assert.equal(updateQuickSales(rules),rules);
});

test('one purchase alias is not counted multiple times and explicit negation is respected',()=>{
 const matcher=compileRules(validateRules([{...legacy('Purchase',[]),keywords:['buy','purchase']}]));
 const result=matcher.decide('采购',clock);
 assert.equal(result.match.intent,'Purchase');assert.equal(result.evidence.length,1);
 assert.equal(matcher.decide('不采购整板',clock).match,null);
 assert.equal(matcher.decide('I do not purchase',clock).match,null);
});

test('ad menu is sent once, a bare project prompts for specifications, explicit procurement keeps the PDF',()=>{
 const {updateQuickSales,quickSalesReply}=require('../src/sales-templates.js');
 const purchase={...legacy('Purchase',[]),keywords:['buy','price']},partner=legacy('Distributor',[]);
 const opts={clock,account,first:true,advertisement:true};
 const m=compileRules(validateRules(updateQuickSales([purchase,partner])));
 const initial=routeIntent(m,'Hi',opts);
 assert.match(initial.plan.reply,/Reply with a number or tell us what you need/);
 for(const vague of ['Yes','Sure','3','I am interested']){
  const next=routeIntent(m,vague,{...opts,state:initial.plan.state,first:false});
  assert.equal(next.plan.reply,'',vague);
  assert.deepEqual(next.plan.state,initial.plan.state);
  assert.equal(next.plan.handoff,false);
 }
 const state=routeIntent(m,'Yes',{...opts,state:initial.plan.state,first:false}).plan.state;
 const project=routeIntent(m,'For project contract',{...opts,state,first:false});
 assert.equal(project.reason.kind,'ad_project');
 assert.equal(project.rule.intent,'Commercial inquiry');
 assert.match(project.plan.reply,/equipment.*project/i);
 assert.equal(project.plan.mediaId,'');
 assert.equal(project.plan.handoff,true);
 assert.deepEqual(project.plan.fields,[]);
 const order=routeIntent(m,'I want to buy cameras for a project contract',{...opts,state,first:false});
 assert.equal(order.rule.intent,'Purchase');
 assert.equal(order.plan.reply,quickSalesReply('en',true));
 assert.equal(order.plan.mediaId,doc);
 assert.equal(order.plan.handoff,true);
 assert.equal(order.plan.fields[0].value,'I want to buy cameras for a project contract');
 assert.equal(routeIntent(m,'2',{...opts,state,first:false}).rule.intent,'Distributor');
 const negative=routeIntent(m,'Not for project contract',{...opts,state,first:false});
 assert.equal(negative.plan.reply,'');
 const ordinary=routeIntent(m,'For project contract',{clock,account,first:true});
 assert.equal(ordinary.reason.kind,'directory');
});
