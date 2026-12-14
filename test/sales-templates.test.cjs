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
 const c=routeIntent(matcher,'catalog',opts);assert.equal(c.plan.mediaId,'');
 assert.equal(routeIntent(matcher,'Hello',opts).plan.mediaId,'');
});
