'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {country,phoneFromJid,referral,nativeReferral}=require('../src/customer-attribution.cjs');
const {parse}=require('../src/native.cjs'),{createReception,extract}=require('../src/whatsapp.cjs');
test('calling code identifies numbering region without treating LID as a phone',()=>{
 assert.equal(country('8613800138000').country,'中国');
 assert.equal(country('60123456789').country,'马来西亚');
 assert.equal(country('919876543210').country,'印度');
 assert.equal(country('lid:60123456789').number,'');
 assert.equal(country('12025550123').country,'共享区号（+1）');
 assert.equal(country('60123456789').countryEn,'Malaysia');
 assert.equal(country('60123456789').region,'MY');
 assert.equal(country('12025550123').countryEn,'');
 assert.equal(country('12025550123').region,'');
 assert.equal(phoneFromJid('60123456789:2@s.whatsapp.net'),'60123456789');
 assert.equal(phoneFromJid('60123456789@lid'),'');
});
test('explicit referral fields distinguish ads, posts and unknown sources',()=>{
 assert.equal(referral({title:'Buy now'}),null);
 assert.equal(referral({source_type:'post',source_id:'123'}).type,'post');
 assert.equal(nativeReferral({extendedTextMessage:{contextInfo:{externalAdReply:{sourceType:'ad',sourceId:'abc',title:'CCTV'}}}}).headline,'CCTV');
 assert.equal(nativeReferral({extendedTextMessage:{contextInfo:{ctwaPayload:'opaque'}}}).type,'ad');
 const row=parse({key:{id:'m1',fromMe:false,remoteJid:'123456789012345@lid',remoteJidAlt:'60123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{extendedTextMessage:{text:'Hi',contextInfo:{externalAdReply:{sourceType:'ad',sourceId:'123'}}}}},{});
 assert.equal(row.from,'lid:123456789012345');assert.equal(row.phoneNumber,'60123456789');assert.equal(row.referral.type,'ad');
 const payload={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'12345'},messages:[{id:'m',from:'60123456789',type:'text',text:{body:'hi'},timestamp:'1800000000',referral:{source_type:'ad',source_id:'123'}}]}}]}]};
 assert.equal(extract(payload,'12345')[0].referral.sourceId,'123');
});
test('contact retains first confirmed ad attribution and later known phone without changing routing ID',()=>{
 const clock=1800000000000,phone='lid:123456789012345';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345'}),getRules:()=>[]});
 try{
  s.enqueue([{id:'one',from:phone,name:'A',text:'Hello',timestamp:clock},{id:'two',from:phone,name:'A',text:'Hi',timestamp:clock,phoneNumber:'60123456789',referral:{type:'ad',sourceId:'ad1',headline:'Camera'}},{id:'three',from:phone,name:'A',text:'Hi again',timestamp:clock}]);
  assert.deepEqual(s.unknownPhones(),[]);s.learnNumber(phone,'60123456789');
  const c=s.conversation(phone);
  assert.equal(c.customer.phone,phone);assert.equal(c.customer.number,'+60123456789');assert.equal(c.customer.country,'马来西亚');assert.equal(c.customer.source,'ad');assert.equal(c.customer.ad.sourceId,'ad1');
  assert.equal(c.inbound.find(x=>x.id==='one').source,'unknown');assert.equal(c.inbound.find(x=>x.id==='two').source,'ad');assert.equal(s.search('60123456789').length,1);
 }finally{s.close();}
});

test('old database schema can be opened directly by workbench and migration is idempotent',()=>{
 const {DatabaseSync}=require('node:sqlite'),{ensureAttributionColumns}=require('../src/customer-attribution.cjs');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT); CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT); INSERT INTO contacts VALUES('60123456789','Existing'); INSERT INTO messages VALUES('m','60123456789');");
  ensureAttributionColumns(db);ensureAttributionColumns(db);
  assert.equal(db.prepare('SELECT phone_number,referral FROM contacts').get().phone_number,'');
  assert.equal(db.prepare('SELECT referral FROM messages').get().referral,'');
  assert.equal(db.prepare('SELECT name FROM contacts').get().name,'Existing');
 }finally{db.close();}
});

test('existing unknown LID contact can be updated without creating a second conversation',()=>{
 const clock=1800000000000,phone='lid:123456789';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345'}),getRules:()=>[]});
 try{s.enqueue([{id:'one',from:phone,name:'A',text:'Hello',timestamp:clock}]);assert.deepEqual(s.unknownPhones(),[phone]);s.learnNumber(phone,'60123456789');assert.deepEqual(s.unknownPhones(),[]);assert.equal(s.conversation(phone).customer.number,'+60123456789');assert.equal(s.search('+60123456789').length,1);assert.equal(s.conversation(phone).inbound.length,1);}finally{s.close();}
});

test('duplicate delivery enriches only missing attribution for the same customer without replaying the message',()=>{
 const clock=1800000000000,phone='lid:123456789',other='lid:987654321';
 let received=0,changes=0;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[],onInbound:n=>received+=n,onChange:()=>changes++});
 const message={id:'original',from:phone,name:'Customer',text:'Hello',timestamp:clock};
 try{
  s.enqueue([message,{id:'other',from:other,name:'Other',text:'Hi',timestamp:clock}]);
  assert.equal(received,2);assert.equal(s.conversation(phone).customer.number,'');
  const before=changes;
  s.enqueue([{...message,phoneNumber:'60123456789',referral:{type:'ad',sourceId:'ad1',headline:'Camera'}}]);
  assert.equal(received,2);assert.ok(changes>before);
  const c=s.conversation(phone);
  assert.equal(c.customer.number,'+60123456789');assert.equal(c.customer.ad.sourceId,'ad1');assert.equal(c.inbound.length,1);assert.equal(c.inbound[0].ad.sourceId,'ad1');
  assert.equal(s.search('+60123456789').length,1);
  assert.equal(s.recentPreviews().find(x=>x.id==='original').ad.sourceId,'ad1');
  s.enqueue([{...message,phoneNumber:'919876543210',referral:{type:'post',sourceId:'ad2'}}]);
  s.enqueue([{...message,from:other,phoneNumber:'8613800138000',referral:{type:'ad',sourceId:'wrong'}}]);
  assert.equal(s.conversation(phone).customer.number,'+60123456789');assert.equal(s.conversation(phone).customer.ad.sourceId,'ad1');
  assert.equal(s.conversation(other).customer.number,'');assert.equal(s.conversation(other).customer.source,'unknown');
  assert.equal(s.unreadCount().messages,2);assert.equal(received,2);
 }finally{s.close();}
});
