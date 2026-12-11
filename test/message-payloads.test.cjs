'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs');

test('recent previews omit attachment envelopes, bound text and refresh after database changes',()=>{
 const clock=1800000000000,phone='lid:123456789',raw='x'.repeat(180000);
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345'}),getRules:()=>[]});
 try{
  s.enqueue([{id:'m1',from:phone,name:'Customer',text:'A'.repeat(8192),timestamp:clock,attachment:{provider:'native',raw,name:'demo.pdf',mime:'application/pdf',caption:'caption'},referral:{type:'ad',sourceId:'a1',headline:'Camera'}}]);
  const first=s.recentPreviews()[0];
  assert.equal(first.id,'m1');assert.equal(first.body.length,240);assert.equal(first.attachment,1);assert.equal(first.source,'ad');assert.equal(first.ad.sourceId,'a1');
  assert.equal(first.number,'');assert.ok(JSON.stringify(first).length<2000);assert.ok(!JSON.stringify(first).includes(raw));
  first.body='modified';assert.equal(s.recentPreviews()[0].body.length,240);
  s.learnNumber(phone,'60123456789');assert.equal(s.recentPreviews()[0].number,'+60123456789');
  const compact=s.conversation(phone,true).inbound[0],full=s.conversation(phone).inbound[0];
  assert.equal(compact.body.length,8192);assert.deepEqual(JSON.parse(compact.attachment),{name:'demo.pdf',caption:'caption'});
  assert.equal(JSON.parse(full.attachment).raw,raw);assert.equal(JSON.parse(s.summary().messages[0].attachment).raw,raw);
  s.enqueue([{id:'m2',from:phone,name:'Customer',text:'Next',timestamp:clock}]);
  const rows=s.recentPreviews();assert.deepEqual(rows.map(x=>x.id),['m2','m1']);assert.equal(rows[0].attachment,0);
 }finally{s.close();}
});
