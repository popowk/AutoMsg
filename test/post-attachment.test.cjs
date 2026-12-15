'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs'),{simulate}=require('../src/reception-tools.cjs'),{FOLLOWUP_MS}=require('../src/intent-menu.cjs');
test('sales attachment allows one responsive text then handoff; expires silently and respects manual takeover',async()=>{
 let clock=1800000000000,fail=false;const calls=[],rules=[],a='123456789',b='987654321',c='123456780',d='123456781';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(p,text,asset)=>{calls.push({p,text,asset});return fail?{ok:false,error:'upload failed'}:{ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const tick=async()=>{for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 let n=0;const push=async(p,text)=>{clock+=1000;s.enqueue([{id:'msg'+(++n),from:p,name:'Customer',text,timestamp:clock}]);await tick();};
 try{
  const doc=s.media.add('Catalogue.pdf','application/pdf',Buffer.from('%PDF-1.4'));
  rules.push({id:'p',intent:'Purchase',priority:20,mode:'contains',keywords:['buy','price'],reply:'Thanks',steps:[{field:'Product',question:'Which product and quantity?',type:'text'},{field:'Quantity',question:'How many?',type:'number'}],completion:'Our team will follow up.',completionMediaId:doc.id,handoff:true});
  await push(a,'buy');await push(a,'Solar CCTV 20 pcs');assert.equal(calls.length,2);assert.equal(calls[1].asset.name,'Catalogue.pdf');assert.equal(s.conversation(a).awaitingFollowup,true);assert.equal(s.contactRow(a).paused,0);
  await push(a,'Your website?');assert.equal(calls[2].text,'https://www.jovisionsecurity.com');assert.equal(calls[2].asset,null);assert.equal(s.contactRow(a).paused,1);assert.match(s.contactRow(a).fields,/Solar CCTV/);await push(a,'price');assert.equal(calls.length,3);
  await push(b,'buy');await push(b,'NVR 12 pcs');assert.equal(s.conversation(b).awaitingFollowup,true);
  clock+=FOLLOWUP_MS+1;s.recover();await tick();assert.equal(s.contactRow(b).paused,1);assert.equal(calls.length,5);await push(b,'Hello');assert.equal(calls.length,5);
  await push(c,'buy');await push(c,'NVR 8 pcs');s.pause(c,true);await push(c,'Thanks');assert.equal(calls.length,7);
  await push(d,'buy');await push(d,'NVR 2 pcs');fail=true;await push(d,'Can you check delivery time?');assert.equal(s.contactRow(d).paused,1);assert.equal(calls.length,10);await push(d,'Hello');assert.equal(calls.length,10);
  const sim=simulate(rules,['buy','Solar CCTV 20 pcs','OK, thank you.','price']);assert.equal(sim[1].state,'awaiting_followup');assert.equal(sim[1].mediaId,doc.id);assert.equal(sim[2].state,'handoff');assert.equal(sim[2].mediaId,'');assert.equal(sim[3].state,'paused');
 }finally{s.close();}
});

test('failed or missing catalogue preserves sales fields and hands off without replaying automation',async()=>{
 const clock=1800000000000,calls=[],rules=[],phone='254712345678',other='254712345679',third='254712345680';let mode='fail';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(p,text,asset)=>{calls.push({p,text,asset});if(mode==='throw')throw Error('transport');return {ok:false,error:'upload failed'};}}),getRules:()=>rules});
 let n=0;const push=async(p,text)=>{s.enqueue([{id:'fail'+(++n),from:p,name:'Customer',text,timestamp:clock}]);for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 try{
  const doc=s.media.add('Catalogue.pdf','application/pdf',Buffer.from('%PDF-1.4'));
  rules.push({id:'p',intent:'Purchase',priority:20,mode:'contains',keywords:['buy','price'],reply:'Thanks',steps:[{field:'Product',question:'Which product?',type:'text'},{field:'Quantity',question:'How many?',type:'number'}],completion:'Our team will follow up.',completionMediaId:doc.id,handoff:true});
  await push(phone,'Buy NVR 12 pcs');assert.equal(calls.length,1);assert.equal(s.contactRow(phone).paused,1);assert.match(s.contactRow(phone).fields,/NVR/);assert.match(s.contactRow(phone).fields,/12/);assert.equal(s.conversation(phone).awaitingFollowup,false);assert.equal(s.conversation(phone).inbound[0].state,'failed');
  await push(phone,'price');assert.equal(calls.length,1);
  mode='throw';await push(other,'Buy NVR 8 pcs');assert.equal(s.contactRow(other).paused,1);assert.match(s.contactRow(other).fields,/8/);assert.equal(s.conversation(other).inbound[0].state,'uncertain');
  s.media.remove(doc.id);await push(third,'Buy NVR 5 pcs');assert.equal(calls.length,2);assert.equal(s.contactRow(third).paused,1);assert.match(s.contactRow(third).fields,/5/);assert.equal(s.conversation(third).inbound[0].state,'failed');
 }finally{s.close();}
});


test('standalone attachment errors pause reception and ambiguous HTTP responses cannot trigger another automatic send',async()=>{
 let clock=1800000000000;const phone='254712345678',rules=[],calls=[];let status=503;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async url=>{calls.push(url);return url.endsWith('/media')?Response.json({id:'file'}):new Response('{}',{status});}});
 const push=async(id,text)=>{s.enqueue([{id,from:phone,name:'A',text,timestamp:clock}]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{const doc=s.media.add('Catalog.pdf','application/pdf',Buffer.from('%PDF-1.4'));rules.push({id:'cat',intent:'Catalog',mode:'contains',priority:1,keywords:['catalog'],reply:'Catalog',mediaId:doc.id});
 await push('first','catalog');assert.equal(s.conversation(phone).inbound[0].state,'uncertain');assert.equal(s.contactRow(phone).paused,1);assert.equal(calls.length,2);
 await push('again','catalog');assert.equal(calls.length,2);
 const manual=await s.manualReply(phone,'Catalog','abcdef0123456789',doc.id);assert.equal(manual.state,'uncertain');assert.equal(calls.length,4);assert.equal((await s.manualReply(phone,'Catalog','abcdef0123456789',doc.id)).state,'uncertain');assert.equal(calls.length,4);
 s.pause(phone,false);status=403;await push('cooldown','catalog');assert.equal(s.conversation(phone).inbound.find(m=>m.id==='cooldown').state,'cooldown');assert.equal(calls.length,4);clock+=61000;await push('reject','catalog');assert.equal(s.conversation(phone).inbound.find(m=>m.id==='reject').state,'failed');assert.equal(s.contactRow(phone).paused,1);
 }finally{s.close();}
});
