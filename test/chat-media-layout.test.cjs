'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const http=require('node:http'),{spawn}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(start,stop)=>{
 const i=source.indexOf(start),j=source.indexOf(stop,i);
 assert.ok(i>=0&&j>i,start);return source.slice(i,j);
};
const script=[
 extract('const beijingTime=','\nlet inboxFingerprint='),
 extract('function element(tag,','function labeled('),
 extract('const messageState=','\nfunction originLabel('),
 extract('function conversationDecision(raw,state){','async function loadConversation(older=false){')
].join('\n');
const ui=new Function(script+';return {visualWidth,compactChatTime,resizeChatMedia};')();
test('image and video dimensions keep the short edge proportional and time retains date context',()=>{
 assert.equal(ui.visualWidth(1920,1080),320);
 assert.equal(ui.visualWidth(1080,1920),203);
 assert.equal(ui.visualWidth(224,224),224);
 assert.equal(ui.visualWidth(44,72),44);
 assert.equal(ui.visualWidth(0,0),320);
 const now=Date.parse('2026-12-30T02:59:16Z');
 assert.equal(ui.compactChatTime(now,now),'10:59');
 assert.equal(ui.compactChatTime(now-86400000,now),'12-29 10:59');
 assert.equal(ui.compactChatTime('2025-01-20T11:07:36Z',now),'2025-01-20 19:07');
});
test('loading thumbnails keep the last message visible without pulling a reader out of history',()=>{
 const resize=new Function('updateChatJump',script+';return resizeChatMedia;')(()=>{});
 const history={scrollHeight:800,scrollTop:490,clientHeight:300,getBoundingClientRect:()=>({top:50})};
 let bottom=240;
 const panel={closest:()=>history,getBoundingClientRect:()=>({bottom})};
 resize(panel,()=>history.scrollHeight+=170);assert.equal(history.scrollTop,970);
 history.scrollTop=270;resize(panel,()=>history.scrollHeight+=100);assert.equal(history.scrollTop,270);
 bottom=20;resize(panel,()=>history.scrollHeight+=42);assert.equal(history.scrollTop,312);

});

// Exercise actual browser layout with the shipped styles and renderer. Only
// synthetic fixtures are served on this ephemeral loopback listener.
async function measure(){
 const history=document.getElementById('chat-history');
 const report={},ctx={current:'test',revision:1,phone:'guest',customer:{}};
 const box=el=>el.getBoundingClientRect();
 const show=m=>{history.replaceChildren();history.chatRows=null;patchChatHistory(history,'test',[m],row=>renderChatBubble(row,ctx));return history.firstElementChild;};
 const photo=async(id,width,caption='',incoming=false)=>{
  window.frameElement.width=String(width);
  const m={key:id,id,mediaId:incoming?'':'local:123:test.png',state:incoming?'paused':'sent',source:incoming?'广告来信 · Test':'AutoMsg 人工发送 · admin',
   kind:incoming?'incoming':'outgoing',time:Date.now(),body:caption,text:incoming?(caption||'收到附件'):'',
   attachment:JSON.stringify({name:'test.png',kind:'image',mime:'image/png',caption})};
  const bubble=show(m),img=bubble.querySelector('img');
  if(!img.complete||!img.naturalWidth)await new Promise((resolve,reject)=>{
   img.addEventListener('load',resolve,{once:true});img.addEventListener('error',()=>reject(Error('image load')),{once:true});
  });
  const b=box(bubble),i=box(img);
  report[id]={width:b.width,image:i.width,height:i.height,gap:b.width-i.width,overflow:history.scrollWidth-history.clientWidth,
   clip:bubble.scrollWidth-bubble.clientWidth,caption:bubble.querySelectorAll('.media-caption').length,
   admin:bubble.querySelector('.media-sender')?.textContent,ad:bubble.querySelector('.ad-source')?.textContent,
   footer:box(bubble.querySelector('.media-footer')).top-i.bottom,
   full:bubble.querySelector('.media-footer .message-time').title};
  if(!incoming){
   patchChatHistory(history,'test',[{...m,receipt_level:2}],()=>{throw Error('receipt replaced existing player');});
   report[id].preserved=img===history.querySelector('img')&&bubble.querySelector('.receipt-read').textContent.includes('对方已读');
  }
 };
 await photo('landscape',850);
 await photo('portrait',850);
 await photo('narrow',340,'Long-'.repeat(70));
 await photo('received',340,'广告来信附图',true);
 const file=show({key:'quote',kind:'outgoing',source:'AutoMsg 人工发送 · admin',id:'abc',mediaId:'local:107374:quote.pdf',
  state:'sent',time:Date.now(),text:'',attachment:JSON.stringify({name:'VeryLongName'.repeat(8)+'.pdf',kind:'document',mime:'application/pdf'})});
 report.pdf={width:box(file).width,overflow:file.scrollWidth-file.clientWidth,links:file.querySelectorAll('a[download]').length,preview:!!file.querySelector('.document-actions button')};
 const msg=show({key:'txt',kind:'outgoing',state:'sent',time:Date.now(),source:'AutoMsg 人工发送 · admin',text:'OK'});
 report.plain=msg.classList.contains('media-bubble');
 return report;
}
const browser=process.env.AUTOMSG_TEST_FIREFOX||(process.env.GITHUB_ACTIONS==='true'&&process.platform==='linux'?'firefox':'');
test('Firefox measures compact photo and PDF bubbles at desktop and phone widths',{skip:!browser,timeout:45000},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-layout-')),css=fs.readFileSync(path.join(__dirname,'../src/ui.css'),'utf8');
 const code="const $=id=>document.getElementById(id),action=f=>f,archivedAccount=true,mediaItems=[],updateChatJump=()=>{};\n"+script+
  "\nconst done=r=>fetch('/result',{method:'POST',body:JSON.stringify(r)});("+measure.toString()+")().then(done,e=>done({error:String(e),stack:e.stack}));";
 let resolve,reject;const result=new Promise((ok,bad)=>{resolve=ok;reject=bad;});
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  const send=(type,data)=>{res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});res.end(data);};
  if(url.pathname==='/')return send('text/html','<!doctype html><iframe width="850" height="680" src="/fixture"></iframe>');
  if(url.pathname==='/fixture')return send('text/html','<!doctype html><link rel="stylesheet" href="/style"><div id="chat-history"></div><script src="/run"></script>');
  if(url.pathname==='/style')return send('text/css',css);
  if(url.pathname==='/run')return send('application/javascript',code);
  if(url.pathname==='/api/attachment'){
   const portrait=url.searchParams.get('id')==='manual:portrait';
   return send('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg" width="'+(portrait?1080:1920)+'" height="'+(portrait?1920:1080)+'"><rect width="100%" height="100%" fill="#979ea2"/></svg>');
  }
  if(url.pathname==='/result'&&req.method==='POST'){
   let data='';req.on('data',d=>{data+=d;if(data.length>4096)req.destroy();});
   req.on('end',()=>{res.end('ok');try{resolve(JSON.parse(data));}catch(e){reject(e);}});return;
  }
  res.writeHead(404);res.end();
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const child=spawn(browser,['--headless','--no-remote','--profile',dir,'http://127.0.0.1:'+server.address().port+'/'],{stdio:['ignore','ignore','pipe']});
 let log='';child.stderr.on('data',d=>{log=(log+d).slice(-800);});
 child.once('error',reject);
 child.once('exit',code=>reject(Error('Firefox stopped '+code+' '+log)));
 const timer=setTimeout(()=>reject(Error('No browser measurements '+log)),30000);
 t.after(async()=>{
  clearTimeout(timer);server.close();server.closeAllConnections();
  if(child.pid&&child.exitCode===null&&child.signalCode===null){
   await new Promise(ok=>{const kill=setTimeout(()=>{child.kill('SIGKILL');ok();},2500);child.once('exit',()=>{clearTimeout(kill);ok();});child.kill();});
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
 });
 const results=await result;
 assert.ok(!results.error,JSON.stringify(results));
 console.log('Chat layout metrics',JSON.stringify(results));
 for(const key of ['landscape','portrait','narrow','received']){
  const r=results[key];assert.ok(r.image>100&&r.gap>=10&&r.gap<=14,JSON.stringify(r));
  assert.ok(Math.abs(r.image/r.height-(key==='portrait'?9/16:16/9))<0.01);
  assert.ok(r.clip<=1&&r.overflow<=1);assert.match(r.full,/\d{2}:\d{2}:\d{2}/);
  if(key!=='received'){assert.equal(r.admin,'admin');assert.equal(r.preserved,true);}
 }
 assert.ok(results.landscape.footer>=0&&results.landscape.footer<=10);
 assert.equal(results.received.caption,1);assert.equal(results.received.ad,'广告来信');
 assert.ok(results.narrow.width<320&&results.narrow.caption===1);
 assert.ok(results.pdf.width<320&&results.pdf.overflow<=1&&results.pdf.links===1&&results.pdf.preview);
 assert.equal(results.plain,false);
});
