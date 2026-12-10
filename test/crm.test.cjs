'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs'),{matchIntent,validateRules}=require('../src/rules.cjs');
test('welcome and fallback after regular matches',()=>{
 const make=(id,mode,keywords=[])=>({id,intent:id,mode,keywords,priority:1,reply:id});
 const rules=validateRules([make('welcome','welcome'),make('default','fallback'),make('buy','contains',['buy'])]);
 assert.equal(matchIntent('buy',rules,{first:true}).id,'buy');
 assert.equal(matchIntent('hi',rules,{first:true}).id,'welcome');
 assert.equal(matchIntent('hi',rules).id,'default');
 assert.throws(()=>validateRules([make('a','fallback'),make('b','fallback')]));
});
test('profile, filtering, export and diagnostics',()=>{
 const now=1800000000000,phone='123456789';
 const s=createReception({file:':memory:',now:()=>now,getSettings:()=>({enabled:false}),getRules:()=>[]});
 s.enqueue([{id:'m1',from:phone,name:'Customer',text:'Hi',timestamp:now}]);
 s.profile(phone,{tags:['Dealer','Dealer'],note:'Follow up',stage:'following'});
 assert.equal(s.search('Dealer','following').length,1);assert.equal(s.search('Dealer','won').length,0);
 assert.deepEqual(JSON.parse(s.conversation(phone).customer.tags),['Dealer']);
 assert.equal(s.exportCustomers()[0].note,'Follow up');assert.equal(s.diagnostics().length,0);s.close();
});
