'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{decision}=require('../scripts/release-guard.cjs');
const r=(tag_name,draft=false)=>({tag_name,draft});
test('verified publication refuses a newer already-published version in the same channel',()=>{
 assert.equal(decision('v0.1.655-preview',[[r('v0.1.629-preview')],[r('v0.1.656-preview')]]),'skip');
 assert.equal(decision('v0.1.655-preview',[[r('v0.1.655-preview')]]),'publish');
 assert.equal(decision('v0.1.655-preview',[[r('v0.1.656-preview',true),r('v0.1.654-preview'),r('custom')]]),'publish');
 assert.equal(decision('v0.1.655-preview',[[r('v0.2.0')]]),'publish');
 assert.equal(decision('v1.9.99',[[r('v1.10.0')]]),'skip');
 assert.equal(decision('v1.10.0',[[r('v1.9.99'),r('v2.0.0-preview')]]),'publish');
 assert.throws(()=>decision('bad',[]),/Invalid/);
 assert.throws(()=>decision('v0.1.655-preview',{}),/Invalid/);
 assert.throws(()=>decision('v0.1.655-preview',[[{}]]),/Invalid/);
});
