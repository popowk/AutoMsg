'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {createMedia,messagePayload}=require('../src/media.cjs');
const {createReception}=require('../src/whatsapp.cjs');
test('file validation and official media payload',async()=>{
 const db=new DatabaseSync(':memory:'),m=createMedia(db);
 assert.throws(()=>m.add('fake.png','image/png',Buffer.from('not png')));
 const a=m.add('catalog.pdf','application/pdf',Buffer.from('%PDF-1.4\n'));
 const result=await messagePayload({settings:{phone:'12345',version:'v25.0',token:'fake'},phone:'123456789',text:'Catalog',asset:m.get(a.id),fetchImpl:async(url,opt)=>{assert.match(url,/\/media$/);assert.equal(opt.body.get('messaging_product'),'whatsapp');return {ok:true,json:async()=>({id:'media123'})};}});
 assert.equal(result.document.id,'media123');assert.equal(result.document.filename,'catalog.pdf');assert.equal(result.document.caption,'Catalog');assert.equal(m.remove(a.id),true);db.close();
});
test('manual and automatic attachment delivery',async()=>{
 const calls=[],clock=1800000000000,phone='123456789',rules=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>rules,fetchImpl:async(url,opt)=>{calls.push(url);return {ok:true,json:async()=>url.endsWith('/media')?{id:'file'}:{messages:[{id:'out'}]}};}});
 const a=s.media.add('catalog.pdf','application/pdf',Buffer.from('%PDF-1.4\n'));
 rules.push({id:'r',intent:'catalog',keywords:['catalog'],priority:1,mode:'contains',reply:'',mediaId:a.id});
 s.enqueue([{id:'m1',from:phone,name:'Customer',text:'catalog',timestamp:clock}]);await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,2);assert.equal(s.summary().messages[0].state,'sent');
 s.pause(phone,true);const out=await s.manualReply(phone,'', '0123456789abcdef',a.id);assert.equal(out.state,'sent');assert.equal(calls.length,4);s.close();
});
