'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {createMedia,deliver}=require('../src/media.cjs');
const {createReception}=require('../src/whatsapp.cjs');
test('validate files and keep attachment data intact',()=>{
 const db=new DatabaseSync(':memory:'),m=createMedia(db);
 assert.throws(()=>m.add('fake.png','image/png',Buffer.from('not png')));
 const a=m.add('catalog.pdf','application/pdf',Buffer.from('%PDF-1.4\n'));
 assert.equal(m.get(a.id).name,'catalog.pdf');assert.equal(m.get(a.id).kind,'document');
 assert.equal(m.remove(a.id),true);db.close();
});
test('manual and automatic attachment delivery',async()=>{
 const calls=[],clock=1800000000000,phone='123456789',rules=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:'12345',nativeSend:async(to,text,asset)=>{calls.push({to,text,asset});return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const a=s.media.add('catalog.pdf','application/pdf',Buffer.from('%PDF-1.4\n'));
 rules.push({id:'r',intent:'catalog',keywords:['catalog'],priority:1,mode:'contains',reply:'',mediaId:a.id});
 s.enqueue([{id:'m1',from:phone,name:'Customer',text:'catalog',timestamp:clock}]);await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,1);assert.equal(calls[0].asset.name,'catalog.pdf');assert.equal(s.summary().messages[0].state,'sent');
 s.pause(phone,true);const out=await s.manualReply(phone,'', '0123456789abcdef',a.id);assert.equal(out.state,'sent');assert.equal(calls.length,2);s.close();
});

test('manual attachment retry checks the original caption even if the asset was removed',async()=>{
 const calls=[],clock=1800000000000,phone='123456789',id='1234567890abcdef';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,kind:'native',phone:'12345',nativeSend:async(to,text,asset)=>{calls.push({to,text,asset});return {ok:true,id:'out'+calls.length};}}),getRules:()=>[]});
 try{
  s.enqueue([{id:'m1',from:phone,name:'Customer',text:'hello',timestamp:clock}]);s.pause(phone,true);
  const a=s.media.add('catalog.pdf','application/pdf',Buffer.from('%PDF-1.4\n'));
  const caption='Catalog\nDetails';
  assert.equal((await s.manualReply(phone,caption,id,a.id)).state,'sent');
  s.media.remove(a.id);
  assert.equal((await s.manualReply(phone,caption,id,a.id)).state,'sent');
  await assert.rejects(s.manualReply(phone,'different',id,a.id),/请求 ID 重复/);
  assert.equal(calls.length,1);assert.equal(calls[0].text,caption);
 }finally{s.close();}
});

test('manual recovery finds older request IDs without expanding history or crossing customer scope',async()=>{
 let clock=1800000000000,calls=0;const phone='123456789',other='123456780',id='1'.padStart(32,'0'),otherId='2'.padStart(32,'0');
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',kind:'native',nativeSend:async()=>({ok:true,id:'out'+(++calls)})}),getRules:()=>[]});
 try{
  for(const [index,p] of [phone,other].entries()){s.enqueue([{id:'in'+index,from:p,name:'Customer',text:'hello',timestamp:clock}]);s.pause(p,true);}
  await s.manualReply(phone,'old message',id);await s.manualReply(other,'other customer',otherId);
  for(let i=3;i<=202;i++){clock++;await s.manualReply(phone,'new '+i,String(i).padStart(32,'0'));}
  const normal=s.conversation(phone,true);assert.equal(normal.outgoing.length,200);assert.ok(!normal.outgoing.some(row=>row.id===id));assert.equal(normal.pendingOutgoing,undefined);
  const recovered=s.conversation(phone,true,[id,id,otherId,'invalid',normal.outgoing[0].id]);
  assert.equal(recovered.outgoing.length,200);assert.deepEqual(recovered.pendingOutgoing.map(row=>row.id),[id]);assert.equal(recovered.pendingOutgoing[0].body,'old message');
  assert.equal(s.conversation(phone,true,Array(65).fill(id)).pendingOutgoing,undefined);
  const before=calls;assert.equal((await s.manualReply(phone,'old message',id)).state,'sent');assert.equal(calls,before);
 }finally{s.close();}
});

test('catalogue requests enter the purchase flow and its completion sends the original PDF',async()=>{
 let clock=1800000000000;const calls=[],phone='123456789',rules=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(p,text,asset)=>{calls.push({p,text,asset});return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const tick=async()=>{for(let i=0;i<60&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 try{const bytes=Buffer.from('%PDF-1.4\ncatalogue'),doc=s.media.add('Product Manual.pdf','application/pdf',bytes);
 rules.push({id:'purchase',intent:'Purchase',priority:20,mode:'contains',keywords:['buy'],reply:'Thank you',steps:[{field:'Product',question:'Which product?',type:'text'},{field:'Quantity',question:'How many?',type:'number'}],completion:'Here is our catalogue.',completionMediaId:doc.id,handoff:true},{id:'catalogue',intent:'Catalog',priority:10,mode:'contains',keywords:['catalog'],reply:'Here is our catalogue.',steps:[],completionMediaId:doc.id,handoff:true});
 const enqueue=async(id,p,text)=>{clock+=1000;s.enqueue([{id,from:p,name:'Customer',text,timestamp:clock}]);await tick();};
 await enqueue('a',phone,'buy');await enqueue('b',phone,'NVR');await enqueue('c',phone,'12');
 assert.equal(calls.length,3);assert.equal(calls[2].asset.name,'Product Manual.pdf');assert.deepEqual(Buffer.from(calls[2].asset.data),bytes);assert.equal(calls[2].asset.kind,'document');assert.equal(s.contactRow(phone).paused,0);assert.equal(s.conversation(phone,true).awaitingFollowup,true);assert.equal(s.conversation(phone,true).inbound[0].reply_media_id,doc.id);
 await enqueue('d','987654321','catalog');assert.equal(calls.length,4);assert.equal(calls[3].asset,null);assert.equal(s.contactRow('987654321').intent,'Purchase');
 await enqueue('e','987654321','NVR');await enqueue('f','987654321','12');assert.equal(calls.length,6);assert.equal(calls[5].asset.name,'Product Manual.pdf');assert.deepEqual(Buffer.from(calls[5].asset.data),bytes);
 }finally{s.close();}
});
test('attachment sends respect cancellation and distinguish rejection from uncertain delivery',async()=>{
 const asset={kind:'document',name:'catalog.pdf',mime:'application/pdf',data:Buffer.from('%PDF-1.4')};
 for(const status of [408,500,503,524,403,429]){
  let calls=0;const settings={kind:'native',nativeSend:async()=>{calls++;return {ok:false,status};}};
  const request={settings,phone:'123456789',text:'Catalog',asset};
  assert.equal((await deliver({...request,canSend:()=>false})).cancelled,true);
  const result=await deliver(request);
  assert.equal(calls,1);assert.equal(result.ok,false);assert.equal(!!result.uncertain,status===408||status>=500);
 }
});
