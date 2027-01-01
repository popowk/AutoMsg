'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,explicitRequestRole}=require('../src/rules.cjs');
const {verifyBriefs}=require('../src/brief-verification.cjs');
const {redact,SAMPLES,MIN_SCORE,LEARNED_MIN,MIN_MARGIN}=require('../src/cloud-intent.cjs');
const {assessFirst}=require('../src/first-review.cjs');
const {supportFollowup}=require('../src/support-followup.cjs');
const matcher=compileRules(['Purchase','Distributor','OEM/ODM','Support'].map((intent,i)=>({id:'rule'+i,intent,mode:'contains',receptionMode:'quick',priority:10,keywords:[['buy'],['distributor'],['oem'],['support']][i],handoff:true,reply:intent,completion:intent})));
test('eleven languages distinguish policies, real failures, store locations and waiting for support',()=>{
 const {rows}=verifyBriefs(matcher,Date.now());
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(r=>r.lang)).size,11);
 assert.deepEqual(rows.filter(x=>!x.passed).map(x=>x.text.slice(0,70)),[]);
 const references=new Set(Object.values(SAMPLES).flat());
 assert.ok(rows.every(x=>!references.has(x.text)));assert.deepEqual([MIN_SCORE,MIN_MARGIN,LEARNED_MIN],[.76,.10,.84]);
});
test('a long brief retains the middle objective after redacting identifiers, without relaxing negations',()=>{
 const body='Intro. '+'A description of the available range. '.repeat(64)+'We hope to become an official national distributor. Contact us at sales@example.invalid or +12345678901. '+'Installation and product information. '.repeat(60)+'End.';
 const {storeLocale}=require('../src/customer-context.cjs');
 assert.equal(storeLocale('Showroom kataï, showroom kataï.'),'bn');
 assert.equal(storeLocale('Showroom installation problem'),'');
 const clean=redact(body);assert.ok(Array.from(clean).length<=1800);
 assert.match(clean,/official national distributor/);assert.doesNotMatch(clean,/example\.invalid|12345678901/);
 assert.equal(explicitRequestRole('We do not want to be limited to retail. '+body+' Please send your technical support policy.'),'distributor');
 assert.equal(explicitRequestRole('I do not want to become your regional distributor. I need technical support.'),'support');
 assert.equal(explicitRequestRole('My installed camera stopped working. I also want to become your distributor.'),'support');
 for(const input of ['We do not want to become a distributor. Please explain distributor terms and warranty policy.','Please send the technical support policy.','We plan to resell your products. Please send distributor terms. My camera is not working.','We want to become a dealer. Our client needs repairs.']){
  assert.equal(assessFirst(input,'Support'),'');
 }
});
test('split support reports only use an explicit service person, never a device or a menu option',()=>{
 const pairs={en:['The technician','Not online'],zh:['工程师','不在线'],es:['El técnico','No responde'],fr:['Le technicien','ne répond pas'],pt:['O técnico','não responde'],ar:['الفني','لا يرد'],bn:['সাপোর্ট টিম','অনলাইনে নেই'],ne:['प्राविधिक','अनलाइन छैनन्'],ms:['Juruteknik','tidak dalam talian'],id:['Teknisi','tidak online'],vi:['Kỹ thuật viên','không trả lời']};
 for(const [lang,[subject,value]] of Object.entries(pairs)){
  assert.equal(supportFollowup(value,{intent:'Support',subject})?.language,lang,lang);
  assert.equal(supportFollowup(value,{intent:'Purchase',subject}),null);
 }
 for(const subject of ['Camera','NVR','Support','4',''])assert.equal(supportFollowup('Not online',{intent:'Support',subject}),null);
});
