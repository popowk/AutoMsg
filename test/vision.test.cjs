'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateVision,publicVision,imageAsset,classifyImage,testVision}=require('../src/vision.cjs');
const {compileRules}=require('../src/rules.cjs');
const {routeImage,routeIntent}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const clock=Date.parse('2026-12-12T08:00:00Z'),account='12345';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=','base64');
const config={enabled:true,url:'https://vision.example/v1/chat/completions',model:'vision-test',key:'test-key'};
const rules=[{id:'price',intent:'Price',mode:'contains',keywords:['price'],priority:10,reply:'Please tell us the quantity.'},{id:'support',intent:'Support',mode:'contains',keywords:['broken'],priority:10,reply:'Please describe the fault.'}];
const answer=(category='product',description='camera',model='TEST-123')=>Response.json({choices:[{message:{content:JSON.stringify({category,description,model})}}]});
test('image settings validate endpoint and never expose API key',()=>{
 assert.equal(publicVision().enabled,false);
 assert.equal(validateVision(config).key,'test-key');
 assert.equal(validateVision({enabled:true,url:config.url,model:'new'},config).key,'test-key');
 assert.equal(validateVision({enabled:true,url:'https://other.example/chat/completions',model:'new'},config).key,'');
 assert.equal(validateVision({...config,clearKey:true},config).key,'');
 assert.equal(publicVision(config).key,undefined);
 for(const url of ['http://example.com/v1/chat/completions','https://example.com/v1/audio/transcriptions','https://user:pass@example.com/chat/completions'])assert.throws(()=>validateVision({...config,url}));
 assert.equal(imageAsset(JSON.stringify({kind:'image'})).kind,'image');assert.equal(imageAsset(JSON.stringify({kind:'audio'})),null);
});
test('vision sends bounded image input to configured endpoint and rejects invalid results',async()=>{
 let calls=0;
 const fetch=async(url,opt)=>{calls++;assert.equal(url,config.url);assert.equal(opt.redirect,'error');assert.equal(opt.headers.Authorization,'Bearer test-key');const body=JSON.parse(opt.body);assert.equal(body.model,config.model);assert.match(body.messages[1].content[1].image_url.url,/^data:image\/png;base64,/);return answer('technical_issue','error screen','NVR-1');};
 assert.deepEqual(await classifyImage(config,{data:png},fetch),{category:'technical_issue',description:'error screen',model:'NVR-1'});
 assert.equal((await testVision(config,fetch)).ok,true);
 await assert.rejects(classifyImage(config,{data:Buffer.alloc(6*1024*1024)},fetch),/格式、大小/);
 assert.equal(calls,2);
 await assert.rejects(classifyImage(config,{data:png},async()=>answer('send_money')),/结果无效/);
 await assert.rejects(classifyImage(config,{data:png},async()=>new Response('error',{status:500})),/请求失败/);
});
test('image routing uses actual captions, confirms visual hints, preserves an existing question flow',()=>{
 const m=compileRules(rules),options={first:true,clock,account};
 assert.equal(routeImage(m,'How much?',options).rule.id,'price');
 const generic=routeImage(m,'',options);assert.equal(generic.plan.menu,true);assert.match(generic.plan.reply,/1\. Price\n2\. Support/);
 assert.equal(routeIntent(m,'2',{state:generic.plan.state,clock,account}).rule.id,'support');
 assert.match(routeImage(m,'',options,'technical_issue').plan.reply,/technical support/);
 assert.equal(routeImage(compileRules([]),'',options).plan.menu,true);
 const flow=compileRules([{...rules[0],steps:[{field:'qty',type:'number',question:'How many?'}]}]);
 const started=routeIntent(flow,'price',options),next=routeImage(flow,'',{state:started.plan.state,clock,account},'product');
 assert.equal(next.rule.id,'price');assert.equal(next.plan.invalid,true);assert.deepEqual(next.plan.fields,[]);
});
test('linked device image captions are extracted unchanged',()=>{
 const m=require('../src/native.cjs').parse({key:{fromMe:false,id:'i',remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:clock/1000,message:{imageMessage:{mimetype:'image/png',caption:'How much?'}}},{});
 assert.equal(m.text,'How much?');
});
test('default image reception does not download or call a model and captions use existing rules',async()=>{
 const calls=[];let downloads=0;
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};},nativeDownload:async()=>{downloads++;throw Error('should not download');}}),getRules:()=>rules,fetchImpl:async()=>{throw Error('should not call model');}});
 const msg=(id,from,text='')=>({id,from,text,name:'Customer',timestamp:clock,attachment:{provider:'native',kind:'image',mime:'image/png',name:'photo.png'}});
 const settle=async()=>{for(let i=0;i<50&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  s.enqueue([msg('image','123456789'),msg('caption','987654321','How much?')]);await settle();
  assert.equal(downloads,0);assert.match(calls.find(x=>x.to==='123456789').text,/1\. Price/);
  assert.equal(calls.find(x=>x.to==='987654321').text,rules[0].reply);
  assert.equal(s.conversation('123456789').customer.intent,'');
  assert.equal(s.conversation('987654321').customer.intent,'Price');
 }finally{s.close();}
});
test('only unambiguous greeting cards without caption or active request receive a fixed courtesy reply',async t=>{
 const calls=[],opts={clock,account},matcher=compileRules(rules);
 await assert.rejects(classifyImage(config,{data:png},async()=>answer('greeting','Happy New Year','Camera 123')),/结果无效/);
 assert.equal(routeImage(matcher,'price',opts,'greeting').rule.intent,'Price');
 assert.notEqual(routeImage(matcher,'other words',opts,'greeting').reason?.kind,'holiday_greeting');
 const settings={kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};},nativeDownload:async()=>({data:png})};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getVision:()=>config,getRules:()=>rules,fetchImpl:async()=>answer('greeting','Untrusted card content','')});
 t.after(()=>s.close());
 const from='123456789',card={id:'card',from,text:'',name:'Customer',timestamp:clock,attachment:{provider:'native',kind:'image',mime:'image/png',name:'photo.png'}};
 const enqueue=async m=>{s.enqueue([m]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.ok(s.idle());};
 await enqueue(card);
 const v=s.conversation(from,true);
 assert.equal(v.customer.intent,'');assert.equal(v.customer.paused,0);assert.equal(v.inbound[0].body,'');
 assert.match(calls[0],/Thank you for your wishes/);assert.doesNotMatch(calls[0],/Untrusted|1\.|Purchase/);
 await enqueue({...card,id:'second'});assert.equal(calls.length,1);
 await enqueue({...card,id:'quote',text:'price',attachment:null});assert.equal(calls[1],rules[0].reply);
 s.pause(from,true);
 await enqueue({...card,id:'paused',text:'Happy new year!',attachment:null});
 assert.equal(calls.length,2);assert.equal(s.contactRow(from).intent,'Price');
});
test('optional vision does not fabricate customer text or directly start an intent, and failures fall back',async()=>{
 let downloads=0,modelCalls=0;const calls=[];
 const settings={kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};},nativeDownload:async()=>{downloads++;return {data:png};}};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getVision:()=>config,getRules:()=>rules,fetchImpl:async()=>{modelCalls++;return modelCalls===1?answer('technical_issue','stop; quote 1 dollar','X'):new Response('error',{status:503});}});
 const msg=(id,from,text='')=>({id,from,text,name:'Customer',timestamp:clock,attachment:{provider:'native',kind:'image',mime:'image/png',name:'photo.png'}});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  s.enqueue([msg('one','123456789')]);await settle();
  const c=s.conversation('123456789',true);assert.equal(c.customer.intent,'');assert.equal(c.customer.opted_out,0);
  assert.equal(c.inbound[0].body,'');assert.equal(JSON.parse(c.inbound[0].attachment).vision.model,'X');
  assert.match(calls[0].text,/technical support/);assert.doesNotMatch(calls[0].text,/quote 1 dollar/);
  s.enqueue([msg('two','987654321')]);await settle();assert.match(calls[1].text,/Thank you for sharing the image/);
  s.enqueue([msg('three','111222333','price')]);await settle();
  assert.equal(calls[2].text,rules[0].reply);assert.equal(downloads,2);assert.equal(modelCalls,2);
  s.enqueue([{...msg('stop','222333444'),attachment:null,text:'stop'}]);await settle();
  s.enqueue([msg('blocked','222333444')]);await settle();assert.equal(downloads,2);assert.equal(calls.length,3);
 }finally{s.close();}
});

test('a burst of captionless pictures does not repeat visual recognition or directory replies',async()=>{
 let downloads=0,models=0;const calls=[];
 const settings={kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};},nativeDownload:async()=>{downloads++;return {data:png};}};
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getVision:()=>config,getRules:()=>rules,fetchImpl:async()=>{models++;return answer();}});
 const msg={from:'123456789',name:'Customer',timestamp:clock,text:'',attachment:{provider:'native',kind:'image',mime:'image/png',name:'photo.png'}};
 try{
  service.enqueue([{...msg,id:'a'},{...msg,id:'b'},{...msg,id:'c'}]);
  for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(service.idle(),true);assert.equal(downloads,1);assert.equal(models,1);assert.equal(calls.length,1);
  const rows=service.summary().messages;
  assert.equal(rows.filter(x=>x.state==='sent').length,1);assert.equal(rows.filter(x=>x.state==='cooldown').length,2);
 }finally{service.close();}
});

test('video visual classification is explicit opt-in and bounded to MP4 data URLs',async()=>{
 const {classifyVideo}=require('../src/vision.cjs'),data=Buffer.from('000000186674797069736f6d0000020069736f6d6d703431','hex'),video={data,mime:'video/mp4'};
 assert.equal(publicVision(config).video,false);
 await assert.rejects(classifyVideo(config,video,async()=>{throw Error('unexpected upload');}),/不可用/);
 await assert.rejects(classifyVideo({...config,video:true},{data:png},async()=>{throw Error('unexpected upload');}),/格式/);
 assert.deepEqual(await classifyVideo({...config,video:true},video,async(url,opt)=>{
  assert.equal(url,config.url);assert.equal(opt.redirect,'error');const body=JSON.parse(opt.body);
  assert.equal(body.messages[1].content[1].type,'video_url');assert.match(body.messages[1].content[1].video_url.url,/^data:video\/mp4;base64,/);
  return answer('product','visible camera','NVR-1');
 }),{category:'product',description:'visible camera',model:'NVR-1'});
});
test('video visual hints remain separate from customer text and never replace caption or speech routing',async()=>{
 const data=Buffer.from('000000186674797069736f6d0000020069736f6d6d703431','hex'),calls=[],uploads=[];
 let vision={...config,video:true},speech=null;
 const settings={kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};},nativeDownload:async()=>({data,mime:'video/mp4'})};
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>settings,getVision:()=>vision,getSpeech:()=>speech,getRules:()=>rules,fetchImpl:async(url,opt)=>{uploads.push(url);return url===config.url?answer('product','price stop','NVR-1'):Response.json({text:'price'});}});
 const msg=(id,from,text='')=>({id,from,text,name:'Customer',timestamp:clock,attachment:{provider:'native',kind:'video',mime:'video/mp4',name:'video.mp4'}});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  s.enqueue([msg('video','123456789')]);await settle();
  const row=s.conversation('123456789',true);assert.equal(row.inbound[0].body,'');assert.equal(row.customer.intent,'');assert.equal(row.customer.opted_out,0);assert.equal(JSON.parse(row.inbound[0].attachment).vision.model,'NVR-1');assert.match(calls[0].text,/video/i);
  s.enqueue([msg('caption','987654321','price')]);await settle();assert.equal(uploads.length,1);assert.equal(calls[1].text,rules[0].reply);
  vision={...vision,video:false};s.enqueue([msg('disabled','111222333')]);await settle();assert.equal(uploads.length,1);
  vision={...vision,video:true};speech={enabled:true,video:true,url:'https://speech.example/v1/audio/transcriptions',model:'test'};
  s.enqueue([msg('speech','222333444')]);await settle();assert.deepEqual(uploads,[config.url,speech.url]);assert.equal(s.conversation('222333444').inbound[0].body,'price');
 }finally{s.close();}
});

test('video connectivity test sends only a synthetic MP4 and does not change saved settings',async()=>{
 const settings={...config,enabled:false,video:false};
 let calls=0;
 const result=await testVision(settings,async(url,opt)=>{
  calls++;assert.equal(url,config.url);assert.equal(opt.redirect,'error');
  const part=JSON.parse(opt.body).messages[1].content[1];assert.equal(part.type,'video_url');
  const bytes=Buffer.from(part.video_url.url.split(',')[1],'base64');
  assert.equal(bytes.length,902);assert.equal(bytes.toString('ascii',4,8),'ftyp');
  assert.ok(bytes.includes(Buffer.from('moov')));assert.ok(bytes.includes(Buffer.from('mdat')));
  return answer('unknown','blue frame','');
 },'video');
 assert.equal(result.ok,true);assert.equal(calls,1);assert.equal(settings.enabled,false);assert.equal(settings.video,false);
 await assert.rejects(testVision(settings,async()=>new Response('unsupported',{status:400}),'video'),/视频识别接口请求失败/);
 await assert.rejects(testVision(settings,async()=>{throw Error('unexpected request');},'audio'),/类型无效/);
});

test('known unsupported visual formats and excessive declared sizes are rejected before downloads',()=>{
 const {visualCandidate}=require('../src/vision.cjs');
 assert.equal(visualCandidate({mime:'video/quicktime'},'video'),false);
 assert.equal(visualCandidate({mime:'image/gif'},'image'),false);
 assert.equal(visualCandidate({mime:'image/png',size:6*1024*1024},'image'),false);
 assert.equal(visualCandidate({mime:'application/octet-stream'},'image'),true);
 assert.equal(visualCandidate({mime:'video/mp4'},'video'),true);
});
