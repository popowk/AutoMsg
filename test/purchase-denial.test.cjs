'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,validateRules}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs');
const matcher=compileRules(validateRules([{id:'purchase',intent:'Purchase',mode:'contains',keywords:['purchase'],reply:'Sales reply',priority:10,receptionMode:'quick',handoff:true}]));
const negatives=[
 'I do not want to purchase',
 "I don't want to buy",
 'not buying',
 'no need for procurement',
 '不要采购',
 '不需要购买',
 'no quiero comprar',
 'tidak ingin membeli',
 'لا أريد شراء',
];
test('purchase shortcut cannot revive explicitly denied purchase keywords or aliases',()=>{
 for(const message of negatives){
  assert.equal(matcher.direct(message),null,message);
  assert.equal(matcher.purchaseFor(message),undefined,message);
  assert.equal(matcher.quickFor('purchase',message),null,message);
  assert.equal(matcher.semanticFor('purchase',message),null,message);
 }
});
test('purchase shortcut preserves positive, product-only and mixed requests',()=>{
 for(const message of ['I want to purchase cameras','Solar CCTV','100 cameras','I do not want to buy used cameras; I want to purchase new cameras']){
  assert.equal(matcher.purchaseFor(message)?.id,'purchase',message);
 }
});
test('long project-shaped refusal must not enter a purchase flow',()=>{
 const message='I do not want to purchase. This is a project description for reference only, not an instruction to order anything. We are sharing information about an existing installation and are not requesting any commercial service.\n1. 100 units of outdoor cameras\n2. Existing warehouse equipment.';
 assert.equal(matcher.purchaseFor(message),undefined);
 const result=routeIntent(matcher,message,{first:true,account:'test'});
 assert.notEqual(result?.rule?.id,'purchase');
 assert.equal(Boolean(result?.plan?.mediaId),false);
});
