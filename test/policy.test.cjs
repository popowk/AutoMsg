'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateSchedule,active,renderReply}=require('../src/reply-policy.cjs');
const {validateRules,matchIntent}=require('../src/rules.cjs');
test('overnight schedules and explicit timezone',()=>{
 const schedule=validateSchedule({mode:'inside',zone:'UTC',days:[1],start:'22:00',end:'06:00'});
 assert.equal(active(schedule,Date.parse('2026-12-07T23:00:00Z')),true);
 assert.equal(active(schedule,Date.parse('2026-12-08T05:00:00Z')),true);
 assert.equal(active(schedule,Date.parse('2026-12-08T06:00:00Z')),false);
 const r=validateRules([{id:'r',intent:'hello',mode:'contains',keywords:['hi'],priority:1,reply:'hello',schedule}]);assert.equal(matchIntent('hi',r,{clock:Date.parse('2026-12-08T05:00:00Z')}).id,'r');assert.equal(matchIntent('hi',r,{clock:Date.parse('2026-12-08T06:00:00Z')}),null);
});
test('reply variables are single pass and scoped to current flow',()=>assert.equal(renderReply('Hi {{name}}, {{field:Product}} / {{field:Unknown}}',{name:'{{phone}}',phone:'123',fields:[{field:'Product',value:'Camera'}]}),'Hi {{phone}}, Camera / {{field:Unknown}}'));
