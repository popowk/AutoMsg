'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {callRecord,callAsset}=require('../src/call-events.cjs');
const {createNative}=require('../src/native.cjs');
const {extract}=require('../src/gateway.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const {payload}=require('../src/notifications.cjs');
const {compileRules}=require('../src/rules.cjs'),{routeMedia,routeIntent,callReply}=require('../src/intent-menu.cjs');
const clock=Date.now(),phone='60123456789',account='12345';
const offer={id:'call-a',from:phone+'@s.whatsapp.net',chatId:phone+'@s.whatsapp.net',date:new Date(clock),isVideo:false,status:'offer',offline:false};
test('call adapters distinguish voice and video, deduplicate IDs, reject group and stale offers',()=>{
 const voice=callRecord(offer,'s.whatsapp.net',clock);
 assert.equal(voice.attachment.kind,'voice_call');assert.equal(voice.text,'');assert.equal(voice.phoneNumber,phone);
 assert.equal(callRecord({...offer,from:'123456789@lid',chatId:'123456789@lid'},'s.whatsapp.net',clock).id,voice.id);
 assert.equal(callRecord({...offer,id:'b',isVideo:true},'s.whatsapp.net',clock).attachment.kind,'video_call');
 for(const o of [{...offer,isGroup:true},{...offer,chatId:'123@g.us'},{...offer,fromMe:true},{...offer,offline:true},{...offer,date:new Date(clock-301000)}])assert.equal(callRecord(o,'s.whatsapp.net',clock),null);
 const event={event:'call.received',session:'sales',payload:{id:'a',from:phone+'@c.us',timestamp:Math.floor(clock/1000),isVideo:true,isGroup:false}};
 assert.equal(extract(event,'sales')[0].attachment.kind,'video_call');assert.deepEqual(extract(event,'other'),[]);assert.deepEqual(extract({...event,event:'call.accepted'},'sales'),[]);
 assert.equal(payload({...voice,phone:voice.from,body:'',received:clock},'json').message_type,'voice_call');
 assert.match(payload({...voice,phone:voice.from,body:'',received:clock},'dingtalk').text.content,/语音来电/);
});
test('native call listener accepts live offers only and ignores stopped sockets',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-call-')),ev=new EventEmitter(),rows=[],rejected=[];
 const engine=createNative({root,now:()=>clock,load:async()=>({useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,user:{id:'12345@s.whatsapp.net'},rejectCall:async(id,from)=>rejected.push([id,from]),end(){}})}),onMessage:(id,items)=>rows.push(...items)});
 try{
  await engine.start(account);ev.emit('connection.update',{connection:'open'});
  ev.emit('call',[offer,{...offer,id:'b',status:'ringing'},{...offer,id:'c',isGroup:true},{...offer,id:'d',isVideo:true}]);
  assert.deepEqual(rows.map(x=>x.attachment.kind),['voice_call','video_call']);await Promise.resolve();assert.deepEqual(rejected.map(x=>x[0]),['call-a','d']);
  engine.stop(account);ev.emit('call',[{...offer,id:'e'}]);assert.equal(rows.length,2);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('unrecognized media guidance preserves active questions and language',()=>{
 const rules=compileRules([{id:'p',intent:'Price',priority:1,mode:'contains',keywords:['price'],reply:'Price?',steps:[{field:'qty',type:'number',question:'Quantity?'}]}]);
 const start=routeIntent(rules,'price',{first:true,clock,account}),state={...start.plan.state,lang:'zh'};
 const guide=routeMedia(rules,{state,clock,account},'audio');
 assert.deepEqual(guide.plan.state,state);assert.deepEqual(guide.plan.fields,[]);assert.match(guide.plan.reply,/语音留言/);assert.match(callReply('zh'),/来电/);
 assert.match(routeMedia(rules,{clock,account},'video').plan.reply,/video/);
});
test('native call-only customer receives apology and directory, preserving later chat flow',async()=>{
 const sent=[],notifications=[];let time=clock;
 const settings={kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{sent.push({to,text});return {ok:true,id:'out'+sent.length};}};
 const rules=[{id:'p',intent:'Price',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?',steps:[{field:'qty',type:'number',question:'How many?'}],completion:'Thanks'}];
 const s=createReception({file:':memory:',now:()=>time,account,getSettings:()=>settings,getRules:()=>rules,getNotification:()=>({enabled:true,url:'https://notify.example/hook',format:'json'}),fetchImpl:async(url,opt)=>{notifications.push(JSON.parse(opt.body));return {ok:true};}});
 const call=(id,video=false)=>callRecord({...offer,id,isVideo:video,date:new Date(time)},'s.whatsapp.net',time);
 const msg=(id,text)=>({id,from:phone,name:'Customer',text,timestamp:time});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  const first=call('first');s.enqueue([first,first]);await settle();
  assert.equal(sent.length,1);assert.match(sent[0].text,/Sorry/);assert.match(sent[0].text,/1\. Price/);assert.equal(notifications.length,1);
  assert.equal(s.conversation(phone,true) .inbound[0].state,'sent');
  assert.equal(callAsset(s.conversation(phone,true).inbound[0].attachment).kind,'voice_call');
  await assert.rejects(s.downloadAttachment(first.id),/附件不存在/);
  time+=1000;s.enqueue([msg('p','price')]);await settle();assert.match(sent[1].text,/How many/);
  time+=301000;const voice=call('second'),video=call('third',true);s.enqueue([voice,video,voice]);await settle();
  assert.equal(sent.length,3);assert.match(sent[2].text,/Sorry/);
  assert.equal(s.conversation(phone).customer.name,'Customer');assert.equal(s.conversation(phone).customer.intent,'Price');
  assert.equal(s.conversation(phone).inbound.find(x=>x.id===video.id).state,'cooldown');
  time+=1000;s.enqueue([msg('quantity','10 pcs')]);await settle();assert.equal(sent[3].text,'Thanks');
  time+=86400001;s.enqueue([call('expired-window')]);await settle();assert.equal(sent.length,5);
  assert.equal(notifications.filter(x=>x.message_type.endsWith('_call')).length,4);
  // Manual follow-up is permitted on linked devices, including after a day.
  const manual=await s.manualReply(phone,'Hello','1234567890abcdef','',true);assert.equal(manual.state,'sent');assert.equal(sent[5].text,'Hello');
 }finally{s.close();}
});
test('video captions enter normal rules and uncaptioned videos request text without uploading',async()=>{
 const sent=[],rules=[{id:'p',intent:'Price',priority:1,mode:'contains',keywords:['price'],reply:'Quantity?'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{sent.push({to,text});return {ok:true,id:'out'+sent.length};}}),getRules:()=>rules,fetchImpl:async()=>{throw Error('must not upload');}});
 try{
  const msg={name:'Customer',timestamp:clock,attachment:{kind:'video',mime:'video/mp4',name:'video.mp4'}};
  s.enqueue([{...msg,from:phone,id:'a',text:''},{...msg,from:'987654321',id:'b',text:'price'}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.match(sent.find(x=>x.to===phone).text,/video/);assert.equal(sent.find(x=>x.to==='987654321').text,'Quantity?');
 }finally{s.close();}
});

test('Cloud video caption is retained for intent matching and notification text',()=>{
 const {extract:cloudExtract}=require('../src/whatsapp.cjs');
 const p={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:account},messages:[{id:'video',from:phone,timestamp:String(clock/1000),type:'video',video:{id:'123',mime_type:'video/mp4',caption:'Need a price'}}]}}]}]};
 const [m]=cloudExtract(p,account);assert.equal(m.text,'Need a price');assert.equal(m.attachment.kind,'video');
 assert.equal(payload({...m,phone:m.from,body:m.text,received:clock},'json').message,'Need a price');
});

test('attachment-only video captions reach local rules and notifications before any media download',async()=>{
 const sent=[],notifications=[],rules=[{id:'p',intent:'Price',priority:1,mode:'contains',keywords:['price'],reply:'Which model?'}];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeDownload:async()=>{throw Error('unexpected media download');},nativeSend:async(to,text)=>{sent.push({to,text});return {ok:true,id:'out'+sent.length};}}),getRules:()=>rules,getNotification:()=>({enabled:true,url:'https://notify.example/hook',format:'json'}),fetchImpl:async(url,opt)=>{notifications.push(JSON.parse(opt.body));return {ok:true};}});
 try{
  s.enqueue([{id:'v1',from:phone,name:'Customer',text:'  ',timestamp:clock,attachment:{kind:'video',mime:'video/mp4',caption:'  Need a price  ',name:'video.mp4'}},{id:'v2',from:'987654321',name:'Other',text:'price',timestamp:clock,attachment:{kind:'video',caption:'unrelated'}}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(s.idle(),true);assert.equal(sent.length,2);
  assert.equal(s.conversation(phone,true).inbound[0].body,'Need a price');
  assert.equal(sent.find(x=>x.to===phone).text,'Which model?');
  assert.equal(notifications.find(x=>x.message_id==='v1').message,'Need a price');
  assert.equal(s.conversation('987654321',true).inbound[0].body,'price');
 }finally{s.close();}
});
test('caption normalization accepts only actual image and video captions',()=>{
 const {captionText}=require('../src/inbound-media.cjs');
 assert.equal(captionText('',JSON.stringify({mime:'video/mp4',caption:' price '})),'price');
 assert.equal(captionText('existing',{kind:'image',caption:'other'}),'existing');
 assert.equal(captionText('',{kind:'document',caption:'price',name:'price.pdf'}),'');
 assert.equal(captionText('',{kind:'video_call',caption:'price'}),'');
 assert.equal(captionText('',{kind:'video',name:'price.mp4',description:'price'}),'');
 assert.equal(captionText('',{kind:'video',caption:123}),'');
 assert.equal(captionText('original','invalid json'),'original');
 assert.equal(captionText('',{kind:'video',caption:'a'.repeat(9000)}).length,8192);
});
