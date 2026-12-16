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

test('rejected attachment and QR response streams are cancelled',async()=>{
 const {download,MAX}=require('../src/inbound-media.cjs');
 const gateway=require('../src/gateway.cjs');
 let cancelled=0;
 function response(status,headers={}){
  return new Response(new ReadableStream({cancel(){cancelled++;}}),{status,headers});
 }
 const settings={phone:'12345',version:'v25.0',token:'test'},asset={id:'42'};
 await assert.rejects(download(settings,asset,async()=>response(404)),/附件已失效/);
 const metadata=()=>new Response(JSON.stringify({url:'https://lookaside.fbsbx.com/media',file_size:20,mime_type:'image/png'}));
 let calls=0;
 await assert.rejects(download(settings,asset,async()=>++calls===1?metadata():response(200,{'content-length':String(MAX+1)})),/附件过大/);
 calls=0;
 await assert.rejects(download(settings,asset,async()=>++calls===1?metadata():response(503)),/附件下载失败/);
 const g={port:3000,session:'default',key:'test'};
 await assert.rejects(gateway.download(g,{path:'/api/files/default/file.png'},async()=>response(200,{'content-length':String(MAX+1)})),/附件不可用/);
 await assert.rejects(gateway.qr(g,async()=>response(200,{'content-type':'text/html'})),/二维码暂不可用/);
 assert.equal(cancelled,5);
});

test('manual attachment retry checks the original caption even if the asset was removed',async()=>{
 const calls=[],clock=1800000000000,phone='123456789',id='1234567890abcdef';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async(url)=>{calls.push(url);return {ok:true,json:async()=>url.endsWith('/media')?{id:'file'}:{messages:[{id:'out'}]}};}});
 try{
  s.enqueue([{id:'m1',from:phone,name:'Customer',text:'hello',timestamp:clock}]);s.pause(phone,true);
  const a=s.media.add('catalog.pdf','application/pdf',Buffer.from('%PDF-1.4\n'));
  const caption='Catalog\nDetails';
  assert.equal((await s.manualReply(phone,caption,id,a.id)).state,'sent');
  s.media.remove(a.id);
  assert.equal((await s.manualReply(phone,caption,id,a.id)).state,'sent');
  await assert.rejects(s.manualReply(phone,'different',id,a.id),/请求 ID 重复/);
  assert.equal(calls.length,2);
 }finally{s.close();}
});

test('manual recovery finds older request IDs without expanding history or crossing customer scope',async()=>{
 let clock=1800000000000,calls=0;const phone='123456789',other='123456780',id='1'.padStart(32,'0'),otherId='2'.padStart(32,'0');
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async()=>({ok:true,json:async()=>({messages:[{id:'out'+(++calls)}]})})});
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

test('unused Cloud API and WAHA response streams are cancelled without retrying',async()=>{
 const {deliver,messagePayload}=require('../src/media.cjs'),gateway=require('../src/gateway.cjs');
 const settings={phone:'12345',version:'v25.0',token:'test'},g={port:3000,session:'default',key:'test'};
 let cancelled=0,calls=0;
 function respond(status){
  return async(url,options)=>{
   calls++;assert.equal(options.redirect,'error');
   return new Response(new ReadableStream({cancel(){cancelled++;}}),{status});
  };
 }
 const phone='123456789',asset={data:Buffer.from('%PDF-1.4'),kind:'document',mime:'application/pdf',name:'catalog.pdf'};
 assert.deepEqual(await deliver({settings,phone,text:'hello',fetchImpl:respond(503)}),{ok:false,status:503});
 await assert.rejects(messagePayload({settings,phone,text:'catalog',asset,fetchImpl:respond(400)}),/素材上传失败 HTTP 400/);
 assert.deepEqual(await gateway.status(g,respond(503)),{ok:false,status:503,state:'unavailable'});
 assert.deepEqual(await gateway.send(g,phone,'hello',respond(429)),{ok:false,status:429});
 assert.deepEqual(await gateway.action(g,'create','http://127.0.0.1:8765',respond(201)),{ok:true,status:201});
 assert.deepEqual(await gateway.action(g,'restart','',respond(200)),{ok:true,status:200});
 assert.deepEqual(await gateway.action(g,'stop','',respond(502)),{ok:false,status:502});
 assert.equal(cancelled,7);assert.equal(calls,7);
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
test('an upload failure never reports catalogue delivery or advances the automatic flow',async()=>{
 const {deliver}=require('../src/media.cjs'),asset={data:Buffer.from('%PDF-1.4'),kind:'document',mime:'application/pdf',name:'catalog.pdf'};let calls=0;
 const r=await deliver({settings:{phone:'12345',version:'v25.0',token:'test'},phone:'123456789',text:'Catalogue',asset,fetchImpl:async url=>{calls++;assert.match(url,/\/media$/);return new Response('',{status:503});}});
 assert.equal(calls,1);assert.deepEqual(r,{ok:false,error:'附件上传失败，尚未发送给客户'});
});


test('attachment upload rejection is safe to retry but send endpoint 5xx and 408 remain uncertain',async()=>{
 const {deliver}=require('../src/media.cjs'),settings={phone:'12345',version:'v25.0',token:'test'},asset={kind:'document',mime:'application/pdf',name:'catalog.pdf',data:Buffer.from('%PDF-1.4')};
 for(const status of [408,500,503,524,403,429]){
  let calls=0;const result=await deliver({settings,phone:'123456789',text:'Catalog',asset,fetchImpl:async url=>{calls++;return url.endsWith('/media')?Response.json({id:'media'}):new Response('{}',{status});}});
  assert.equal(calls,2);assert.equal(result.ok,false);assert.equal(!!result.uncertain,status===408||status>=500);
 }
 let calls=0;const rejected=await deliver({settings,phone:'123456789',text:'Catalog',asset,fetchImpl:async()=>{calls++;return new Response('{}',{status:503});}});assert.equal(calls,1);assert.equal(rejected.ok,false);assert.equal(!!rejected.uncertain,false);
});
