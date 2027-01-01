'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createAuthStore}=require('./auth-store.cjs');
const {createIngestSpool}=require('./ingest-spool.cjs');
const {MAX,mediaLimit,readNativeAttachment,unwrapMessage}=require('./inbound-media.cjs');
const {toJid,fromJid}=require('./message-address.cjs');
const {phoneFromJid,nativeReferral}=require('./customer-attribution.cjs');
const {callRecord}=require('./call-events.cjs');
const jid=id=>toJid(id,'s.whatsapp.net');
function parse(msg,lib,outgoing=false){
 const key=msg?.key,remote=key?.remoteJid||'',m=msg?.message;
 if(!m||key?.fromMe!==outgoing||typeof key.id!=='string')return null;
 const from=fromJid(remote,'s.whatsapp.net');if(!from)return null;
 const ts=Number(msg.messageTimestamp)*1000;if(!Number.isFinite(ts)||ts<=0)return null;
 const content=unwrapMessage(m);if(!content)return null;
 const types=['imageMessage','videoMessage','audioMessage','documentMessage','stickerMessage'];
 const type=types.find(t=>content[t]),item=type?content[type]:null;
 const text=String(content.conversation||content.extendedTextMessage?.text||item?.caption||content.buttonsResponseMessage?.selectedDisplayText||content.listResponseMessage?.title||content.templateButtonReplyMessage?.selectedDisplayText||'').slice(0,8192);
 // Album headers are metadata. The child media carry their own IDs,
 // timestamps and captions. Do not synthesize an extra empty customer turn.
 if(!item&&!text&&content.albumMessage)return null;
 // Call stubs can accompany the separate call event; do not enqueue them as messages.
 const stub=lib?.proto?.WebMessageInfo?.StubType?.[msg.messageStubType];if(!item&&!text&&(msg.messageStubType||typeof stub==='string'||content.protocolMessage||content.reactionMessage||content.senderKeyDistributionMessage))return null;
 let attachment;
 if(item){
  const raw=JSON.stringify(msg,lib.BufferJSON?.replacer);
  attachment={provider:'native',...(raw.length<=256*1024&&Number(item.fileLength||0)<=MAX?{raw}:{unavailable:true}),caption:String(item.caption||'').slice(0,8192),...(Number.isSafeInteger(Number(item.fileLength))&&Number(item.fileLength)>0?{size:Number(item.fileLength)}:{}),kind:type.slice(0,-7),mime:String(item.mimetype||({imageMessage:'image/jpeg',stickerMessage:'image/webp',videoMessage:'video/mp4',audioMessage:'audio/ogg'}[type])||'application/octet-stream').slice(0,100),name:String(item.fileName||type).slice(0,120)};
 }
 return {id:key.id.slice(0,256),from,name:String(msg.pushName||from).slice(0,200),text,timestamp:ts,phoneNumber:phoneFromJid(remote)||phoneFromJid(key.remoteJidAlt)||phoneFromJid(key.senderPn),referral:nativeReferral(content),...(attachment?{attachment}:{})};
}
function createNative({root,load,vault,network=()=>null,networkInterfaces=os.networkInterfaces,onMessage,onRead=()=>{},onReceipt=()=>{},onChange=()=>{},onPhoneMapping=()=>{},unknownPhones=()=>[],shouldRejectCall=()=>true,historyGraceMs=0,schedule=setTimeout,cancel=clearTimeout,now=Date.now}){
 const sessions=new Map();let closed=false,lastNetworkCheck=now();
 function networkKey(){
  try{
   const rows=Object.entries(networkInterfaces()).flatMap(([name,items])=>(items||[]).filter(x=>x&&!x.internal&&typeof x.address==='string'&&x.address&& !/^(?:169\.254\.|fe80:)/i.test(x.address)).map(x=>({name,address:x.address,family:x.family})));
   // Prefer IPv4 when present; ignore IPv6 privacy-address rotation on dual-stack networks.
   const v4=rows.filter(x=>x.family==='IPv4'||x.family===4),usable=v4.length?v4:rows.filter(x=>x.family==='IPv6'||x.family===6);
   return JSON.stringify([...new Set(usable.map(x=>x.name+'='+x.address))].sort());
  }catch{return null;}
 }
 function get(id){if(!sessions.has(id))sessions.set(id,{state:'STOPPED',epoch:0,attempts:0,nextRetryAt:0,socket:null,timer:null,watchdog:null,handshake:null,historyTimer:null,historyWaiting:false,qr:'',busy:0,lib:null,transport:null,detachEvents:null,networkKey:null,networkLost:false,localIds:new Set(),openedAt:0,ingestQueue:[],ingestBytes:0,ingestRows:0,ingestFailures:0,ingestDropped:0,ingestLastFailure:0,ingestSpool:null,ingestStorage:'memory',historySync:{batches:0,received:0,lastAt:0,latest:false}});return sessions.get(id);}
 // Preserve the original order across short local database outages. Only
 // parsed rows are retained, capped per account; never retry outbound sends.
 function signalIngest(id){try{onChange(id);}catch{}}
 function restoreIngest(id,s){
  if(s.ingestSpool||!vault)return;
  s.ingestSpool=createIngestSpool(dir(id),vault,id);
  try{
   const rows=s.ingestSpool.read();
   s.ingestQueue=rows.map(rows=>({rows,bytes:Buffer.byteLength(JSON.stringify(rows))}));
   s.ingestRows=s.ingestQueue.reduce((n,b)=>n+b.rows.length,0);s.ingestBytes=s.ingestQueue.reduce((n,b)=>n+b.bytes,0);
   s.ingestStorage='durable';
  }catch{s.ingestStorage='unreadable';console.error('AutoMsg encrypted ingestion cache unreadable; preserved');}
 }
 function persistIngest(s){
  if(!s.ingestSpool||s.ingestStorage==='unreadable')return;
  try{s.ingestSpool.write(s.ingestQueue.map(b=>b.rows));s.ingestStorage='durable';}
  catch{s.ingestStorage='write_failed';}
 }
 function ingest(id,s,rows){
  if(!rows.length)return true;
  if(!s.ingestQueue.length){
   try{onMessage(id,rows);return true;}catch{s.ingestFailures++;s.ingestLastFailure=now();console.error('AutoMsg native reception failed; queued for retry');}
  }
  let bytes;try{bytes=Buffer.byteLength(JSON.stringify(rows));}catch{bytes=Infinity;}
  if(s.ingestRows+rows.length>400||s.ingestBytes+bytes>2*1024*1024){s.ingestDropped+=rows.length;signalIngest(id);return false;}
  s.ingestQueue.push({rows,bytes});s.ingestRows+=rows.length;s.ingestBytes+=bytes;persistIngest(s);signalIngest(id);return false;
 }
 function retryIngest(id,s){
  // The monitor already runs periodically; no independent retry timers.
  if(!['WORKING','RECONNECTING','STARTING'].includes(s.state))return;
  if(s.ingestStorage==='write_failed')persistIngest(s);
  if(!s.ingestQueue.length)return;
  for(let i=0;i<2&&s.ingestQueue.length;i++){
   const batch=s.ingestQueue[0];
   try{onMessage(id,batch.rows);}catch{s.ingestFailures++;s.ingestLastFailure=now();signalIngest(id);return;}
   s.ingestQueue.shift();s.ingestRows-=batch.rows.length;s.ingestBytes-=batch.bytes;persistIngest(s);
  }
  signalIngest(id);
 }
 function dir(id){if(!/^\d{5,30}$/.test(id))throw Error('无效账号');return path.join(root,id);}
 function reconnect(id,s,epoch,delay){
  cancel(s.timer);s.nextRetryAt=now()+delay;const timer=schedule(()=>{if(closed||s.epoch!==epoch||s.timer!==timer)return;s.timer=null;s.nextRetryAt=0;if(s.busy){reconnect(id,s,epoch,250);return;}const key=networkKey();if(key==='[]'){const changed=!s.networkLost;s.networkLost=true;reconnect(id,s,epoch,5000);if(changed)onChange(id);return;}if(key!==null&&s.networkLost){s.networkLost=false;s.networkKey=key;s.attempts=0;}s.state='STOPPED';void start(id,false,true).catch(()=>{});},delay);s.timer=timer;s.timer?.unref?.();
 }
 function clearHandshake(s){cancel(s.handshake);s.handshake=null;}
 function release(s){const detach=s.detachEvents;s.detachEvents=null;try{detach?.();}catch{}cancel(s.historyTimer);s.historyTimer=null;s.historyWaiting=false;clearHandshake(s);cancel(s.watchdog);s.watchdog=null;const t=s.transport;s.transport=null;try{t?.close();}catch{}}
 function stop(id){const s=get(id);s.epoch++;cancel(s.timer);s.timer=null;s.nextRetryAt=0;const socket=s.socket;s.socket=null;s.qr='';s.state='STOPPED';try{socket?.end(undefined);}catch{}release(s);onChange(id);}
 // Deleted accounts must not leave session entries or active callbacks behind.
 function forget(id){
  const s=sessions.get(id);if(!s)return true;
  if(s.busy)return false;
  if(s.state!=='STOPPED'||s.socket||s.timer||s.watchdog||s.handshake||s.transport)stop(id);
  sessions.delete(id);return true;
 }
 function retry(id,s,epoch,code){
  s.state='RECONNECTING';const delay=code===515&&s.attempts===0?1000:Math.min(120000,2000*2**Math.min(s.attempts,6));s.attempts=Math.min(s.attempts+1,7);reconnect(id,s,epoch,delay);
 }
 async function start(id,reset=false,retrying=!reset){
  if(closed)throw Error('引擎已关闭');if(!load)throw Error('基础安装包未包含内置扫码引擎');
  const s=get(id);if(['WORKING','STARTING','SCAN_QR_CODE'].includes(s.state))return;if(s.busy)throw Error('扫码引擎正在处理请求');
  restoreIngest(id,s);
  if(reset)s.attempts=0;cancel(s.timer);s.timer=null;s.nextRetryAt=0;const key=networkKey();if(key!==null){s.networkKey=key;s.networkLost=key==='[]';}const epoch=++s.epoch;s.qr='';s.historySync={batches:0,received:0,lastAt:0,latest:false};
  // Cold starts while offline must not allocate an auth/socket/proxy stack.
  if(key==='[]'){s.state='RECONNECTING';reconnect(id,s,epoch,5000);onChange(id);return;}
  s.state='STARTING';s.busy++;onChange(id);
  try{
   const lib=await load(),folder=dir(id);if(closed||s.epoch!==epoch)return;
   fs.mkdirSync(folder,{recursive:true,mode:0o700});s.lib=lib;
   const {state,saveCreds}=vault?createAuthStore(folder,lib,vault):await lib.useMultiFileAuthState(folder);if(closed||s.epoch!==epoch)return;
   const make=typeof lib.makeWASocket==='function'?lib.makeWASocket:lib.default;if(typeof make!=='function')throw Error('扫码引擎接口不兼容');
   const transport=await network(id);if(closed||s.epoch!==epoch){try{transport?.close();}catch{}return;}s.transport=transport;if(transport?.closed)throw Error('代理连接已关闭');
   // Network may change during async authentication or proxy initialization.
   const currentKey=networkKey();if(currentKey!==null&&(currentKey==='[]'||s.networkLost||s.networkKey!==null&&currentKey!==s.networkKey)){
    stop(id);s.networkKey=currentKey;s.networkLost=currentKey==='[]';s.attempts=0;s.state='RECONNECTING';reconnect(id,s,s.epoch,s.networkLost?5000:1000);onChange(id);return;
   }
   // Baileys on Node uses node:http/https for outgoing media. That API
   // requires a Node Agent (addRequest), not an Undici Dispatcher (dispatch).
   // Keep the Dispatcher separately for fetch-based download operations.
   const socket=make({auth:state,markOnlineOnConnect:false,syncFullHistory:true,generateHighQualityLinkPreview:false,logger:lib.logger,...(transport?{agent:transport.agent,fetchAgent:transport.agent,options:{dispatcher:transport.dispatcher}}:{})});
   s.socket=socket;
   // Detach only listeners owned by this session, never library listeners.
   const handlers=[],listen=(event,fn)=>{socket.ev.on(event,fn);handlers.push([event,fn]);};
   s.detachEvents=()=>{const off=socket.ev.off||socket.ev.removeListener;if(typeof off==='function')for(const [event,fn] of handlers)try{off.call(socket.ev,event,fn);}catch{}handlers.length=0;};
   listen('creds.update',()=>{if(!closed&&s.epoch===epoch){s.busy++;void Promise.resolve().then(saveCreds).catch(()=>{if(s.epoch===epoch){stop(id);s.state='AUTH_SAVE_FAILED';onChange(id);}}).finally(()=>s.busy--);}});
   const current=()=>!closed&&s.epoch===epoch&&s.socket===socket;
   // A socket may be created successfully but never emit a QR or open/close event.
   // Do not interrupt interactive pairing or any in-flight operation.
   function watchHandshake(){
    if(!current()||s.state!=='STARTING')return;
    s.handshake=null;
    if(s.busy){s.handshake=schedule(watchHandshake,1000);s.handshake?.unref?.();return;}
    stop(id);retry(id,s,s.epoch);onChange(id);
   }
   s.handshake=schedule(watchHandshake,60000);s.handshake?.unref?.();
   // A VLESS bridge can exit before its WebSocket reports a disconnect.
   // Check only transports exposing a closed flag; never switch to direct access.
   function watchTransport(){
    if(!current())return;s.watchdog=null;
    if(transport.closed&&!s.busy){stop(id);retry(id,s,s.epoch);onChange(id);return;}
    s.watchdog=schedule(watchTransport,5000);s.watchdog?.unref?.();
   }
   if(typeof transport?.closed==='boolean'){s.watchdog=schedule(watchTransport,5000);s.watchdog?.unref?.();}
   const applyMapping=(lid,pn)=>{
    if(!current())return;
    const from=fromJid(lid,'s.whatsapp.net'),number=phoneFromJid(pn);
    if(from?.startsWith('lid:')&&number)try{onPhoneMapping(id,from,number);}catch{}
   };
   async function resolveNumbers(ids){
    const store=socket.signalRepository?.lidMapping;if(typeof store?.getPNForLID!=='function')return;
    for(const from of new Set(ids)){
     if(!current())return;
     if(!from.startsWith('lid:'))continue;
     const address=jid(from);try{const pn=await store.getPNForLID(address);if(pn)applyMapping(address,pn);}catch{}
    }
   }
   listen('lid-mapping.update',value=>{
    for(const item of Array.isArray(value)?value:[value])if(item)applyMapping(item.lid,item.pn);
   });
   function finishHistoryWait(){if(!current()||!s.historyWaiting)return;cancel(s.historyTimer);s.historyTimer=null;s.historyWaiting=false;onChange(id);}
   listen('connection.update',u=>{
    if(closed||s.epoch!==epoch)return;
    if(u.qr){clearHandshake(s);s.qr=u.qr;s.state='SCAN_QR_CODE';}
    if(u.connection==='open'){console.info('AutoMsg WhatsApp connection open');clearHandshake(s);s.qr='';s.state='WORKING';s.openedAt=now();s.attempts=0;const liveKey=networkKey();if(liveKey!==null&&(liveKey==='[]'||s.networkLost||s.networkKey!==null&&liveKey!==s.networkKey)){s.networkLost=true;checkNetwork();if(!current())return;}else if(liveKey!==null){s.networkKey=liveKey;s.networkLost=false;}cancel(s.historyTimer);s.historyTimer=null;s.historyWaiting=historyGraceMs>0&&!s.historySync.latest;if(s.historyWaiting){s.historyTimer=schedule(finishHistoryWait,Math.min(10000,historyGraceMs));s.historyTimer?.unref?.();}try{void resolveNumbers(unknownPhones(id)).catch(()=>{});}catch{}}
    if(u.connection==='close'){
      s.socket=null;s.qr='';release(s);const retryEpoch=++s.epoch,code=u.lastDisconnect?.error?.output?.statusCode;
      const isReason=(name,fallback)=>code===fallback||(code!==undefined&&code===lib.DisconnectReason?.[name]);
      if(isReason('loggedOut',401)){s.state='LOGGED_OUT';}
      else if(isReason('connectionReplaced',440)){s.state='CONNECTION_REPLACED';}
      else if(isReason('forbidden',403)){s.state='ACCESS_DENIED';}
      else if(isReason('badSession',500)||isReason('multideviceMismatch',411)){s.state='AUTH_REQUIRED';}
      else retry(id,s,retryEpoch,code);
    }
    onChange(id);
   });
   listen('call',events=>{
    if(!current()||s.state!=='WORKING'||!Array.isArray(events))return;
    const own=String(socket.user?.id||'').split('@')[0].split(':')[0];
    const offers=events.filter(e=>e?.status==='offer'&&(!own||String(e.from||'').split('@')[0].split(':')[0]!==own));
    const rows=offers.map(e=>callRecord(e,'s.whatsapp.net',now())).filter(Boolean);
    if(typeof socket.rejectCall==='function')for(const e of offers){const row=callRecord(e,'s.whatsapp.net',now());if(!row||!shouldRejectCall(id,row.from))continue;s.busy++;void Promise.resolve().then(()=>socket.rejectCall(e.id,e.from)).catch(()=>{}).finally(()=>s.busy--);}
    if(rows.length&&ingest(id,s,rows))void resolveNumbers(rows.filter(row=>!row.phoneNumber).map(row=>row.from)).catch(()=>{});
   });
   const recentAds=new Map();
   function ingestMessages(messages,historical=false,append=false){
    if(!current()||!Array.isArray(messages))return;
    let rows=[],unknown=new Set();
    const flush=()=>{if(!rows.length)return;const batch=rows;rows=[];if(ingest(id,s,batch))for(const row of batch)if(!row.phoneNumber&&unknown.size<500)unknown.add(row.from);};
    const appendRow=row=>{rows.push(row);if(rows.length>=200)flush();};
    for(const msg of messages)try{
      if(msg?.key?.fromMe===true){
       const from=fromJid(msg.key.remoteJid,'s.whatsapp.net'),ad=nativeReferral(unwrapMessage(msg.message));
       if(!historical&&from&&ad?.type==='ad'){if(recentAds.size>=500)recentAds.delete(recentAds.keys().next().value);recentAds.set(from,{ad,at:now()});}
       if(s.localIds.has(msg.key.id))continue;
       const row=parse(msg,lib,true);if(!row||(!row.text&&!row.attachment))continue;
       const freshAppend=append&&s.openedAt>0&&row.timestamp>=Math.floor(s.openedAt/1000)*1000&&Math.abs(now()-row.timestamp)<=60000;
       appendRow({...row,outgoing:true,history:historical&&!freshAppend});continue;
      }
      const row=parse(msg,lib);if(!row)continue;if(historical){appendRow({...row,history:true});continue;}const cached=recentAds.get(row.from);if(cached){recentAds.delete(row.from);if(!row.referral&&now()-cached.at<86400000)row.referral=cached.ad;}appendRow(row);
    }catch{}
    flush();for(const msg of messages)reportReceipt(msg?.key,receiptLevel(msg?.status));if(unknown.size)void resolveNumbers([...unknown]).catch(()=>{});
   }
   listen('messages.upsert',event=>{if(event?.type==='notify'||event?.type==='append')ingestMessages(event.messages,event.type==='append',event.type==='append');});
   listen('messaging-history.set',event=>{if(!current()||!Array.isArray(event?.messages))return;ingestMessages(event.messages,true);s.historySync.batches++;s.historySync.received+=event.messages.length;s.historySync.lastAt=now();if(event.isLatest===true){s.historySync.latest=true;if(s.historyWaiting){finishHistoryWait();return;}}onChange(id);});
   function reportReceipt(key,level){
    const phone=fromJid(key?.remoteJid||'','s.whatsapp.net');
    if(!current()||key?.fromMe!==true||!phone||typeof key.id!=='string'||!key.id||key.id.length>256||!level)return;
    try{onReceipt(id,phone,key.id,level);}catch{}
   }
   const receiptLevel=status=>status===(lib.proto?.WebMessageInfo?.Status?.READ??4)||status===(lib.proto?.WebMessageInfo?.Status?.PLAYED??5)?2:status===(lib.proto?.WebMessageInfo?.Status?.DELIVERY_ACK??3)?1:0;
   listen('message-receipt.update',updates=>{
    if(!current()||!Array.isArray(updates))return;
    for(const {key,receipt} of updates.filter(Boolean)){
     const phone=fromJid(key?.remoteJid||'','s.whatsapp.net'),reader=fromJid(receipt?.userJid||'','s.whatsapp.net');
     if(!phone||!reader||phone!==reader)continue;
     reportReceipt(key,Number(receipt.readTimestamp)>0||Number(receipt.playedTimestamp)>0?2:Number(receipt.receiptTimestamp)>0?1:0);
    }
   });
   listen('messages.update',updates=>{if(!current()||!Array.isArray(updates))return;for(const item of updates){const {key,update}=item||{},phone=fromJid(key?.remoteJid||'','s.whatsapp.net');if(key?.fromMe===false&&phone&&typeof key.id==='string'&&update?.status===(lib.proto?.WebMessageInfo?.Status?.READ??4))try{onRead(id,phone,[key.id]);}catch{}if(key?.fromMe===true)reportReceipt(key,receiptLevel(update?.status));}});
  }catch(e){if(s.epoch===epoch){const failedEpoch=++s.epoch,socket=s.socket;s.socket=null;s.qr='';try{socket?.end(undefined);}catch{}release(s);if(retrying&&!closed)retry(id,s,failedEpoch);else s.state='FAILED';onChange(id);}throw e;}finally{s.busy--;}
 }
 // Called by the existing account monitor; no extra per-account timers.
 // A lost interface or changed address can leave a WebSocket falsely open.
 function checkNetwork(){
  if(closed)return;
  const clock=now(),previous=lastNetworkCheck;lastNetworkCheck=clock;
  for(const [id,s] of sessions)retryIngest(id,s);
  const key=networkKey();if(key===null)return;
  // A long gap in the monitor is a conservative wake/resume signal. The
  // address can be unchanged after sleep while the old WebSocket is stale.
  const resumed=clock-previous>120000;let wakeIndex=0;
  for(const [id,s] of sessions){
   if(!['WORKING','RECONNECTING','STARTING'].includes(s.state))continue;
   if(key==='[]'){if(!s.networkLost){s.networkLost=true;onChange(id);}continue;}
   if(s.networkKey===null&&!s.networkLost){s.networkKey=key;continue;}
   const wake=resumed&&s.state==='WORKING'&&s.openedAt<=previous;
   if(!wake&&!s.networkLost&&s.networkKey===key)continue;
   // Let the current operation settle, but stop admitting new work on a
   // stale socket. Keep the old address until a safe reconnect is possible.
   if(s.busy){
    if(!s.networkLost){s.networkLost=true;onChange(id);}
    continue;
   }
   s.networkKey=key;s.networkLost=false;s.attempts=0;
   if(s.state==='WORKING'||s.state==='STARTING'){
    stop(id);
    if(wake){s.state='RECONNECTING';s.attempts=1;reconnect(id,s,s.epoch,1000+Math.min(5000,250*wakeIndex++));}
    else retry(id,s,s.epoch,515);
    onChange(id);
   }
   else if(s.timer&&s.nextRetryAt>now()+1000){reconnect(id,s,s.epoch,1000);onChange(id);}
  }
 }
 async function action(id,command){
  const s=get(id);
  if(command==='start'||command==='create')await start(id,true);
  else if(command==='restart'){if(s.busy)throw Error('扫码引擎正在处理请求');stop(id);await start(id,true);}
  else if(command==='stop'){if(s.busy)throw Error('扫码引擎正在处理请求');stop(id);}
  else if(command==='logout'){
   if(s.busy)throw Error('扫码引擎正在处理请求');if(!s.socket||s.state!=='WORKING')throw Error('请先连接后退出登录');
   const socket=s.socket;s.epoch++;cancel(s.timer);s.timer=null;s.nextRetryAt=0;s.socket=null;s.qr='';s.state='STOPPED';s.busy++;onChange(id);
   try{await socket.logout();fs.rmSync(dir(id),{recursive:true,force:true});s.ingestQueue=[];s.ingestRows=0;s.ingestBytes=0;s.ingestSpool=null;s.ingestStorage='memory';}finally{try{socket.end(undefined);}catch{}release(s);s.busy--;}
  }else throw Error('操作无效');
  return {ok:true,status:200};
 }
 async function qr(id){const s=get(id);if(!s.qr||!s.lib?.qr)throw Error('二维码暂不可用');return s.lib.qr(s.qr);}
 function status(id){const s=sessions.get(id);if(!s)return {ok:false,state:'STOPPED',name:'',number:'',nextRetryAt:0};const invalid=s.state==='WORKING'&&(!s.socket||s.networkLost||s.transport?.closed===true);return {ok:s.state==='WORKING'&&!invalid,state:invalid?'RECONNECTING':s.state,name:s.socket?.user?.name||'',number:s.socket?.user?.id||'',nextRetryAt:s.nextRetryAt||0,ingest:{pending:s.ingestRows,bytes:s.ingestBytes,failures:s.ingestFailures,dropped:s.ingestDropped,lastFailure:s.ingestLastFailure,storage:s.ingestStorage},historySync:{...s.historySync,waiting:s.historyWaiting}};}
 async function send(id,phone,text,asset){
  const s=get(id),to=jid(phone);if(!to||s.state!=='WORKING'||s.networkLost||!s.socket||s.transport?.closed)throw Error('扫码账号未连接');
  let payload={text,linkPreview:null};if(asset){const data=Buffer.from(asset.data);payload=asset.kind==='image'?{image:data,caption:text,mimetype:asset.mime}:asset.kind==='video'?{video:data,caption:text,mimetype:asset.mime}:{document:data,mimetype:asset.mime,fileName:asset.name,caption:text};}
  const messageId=typeof s.lib?.generateMessageIDV2==='function'?s.lib.generateMessageIDV2(s.socket.user?.id):crypto.randomBytes(16).toString('hex').toUpperCase();
  const remember=value=>{if(!value)return;s.localIds.add(value);while(s.localIds.size>4096)s.localIds.delete(s.localIds.values().next().value);};remember(messageId);
  s.busy++;try{
   const m=await s.socket.sendMessage(to,payload,{messageId,...(asset?{mediaUploadTimeoutMs:60000}:{})});
   remember(m?.key?.id);if(m?.status===(s.lib?.proto?.WebMessageInfo?.Status?.ERROR??0))return {ok:false,error:asset?'平台拒绝发送附件':'平台拒绝发送消息',id:m?.key?.id||''};return {ok:true,id:m?.key?.id||''};
  }catch(e){
   // This exact Baileys error is raised before the encrypted media message
   // is relayed. It is safe to offer manual retry. Never retry an unknown
   // send result or log the raw upload URL (it contains a media token).
   if(asset&&/Media upload failed on all hosts/i.test(String(e?.message||'')))return {ok:false,error:'附件上传失败（WhatsApp 媒体服务器不可达或代理不兼容），请检查网络后补发'};
   throw e;
  }finally{s.busy--;}
 }
 async function read(id,phone,ids){
  const s=get(id),remoteJid=jid(phone);if(!remoteJid||!status(id).ok||typeof s.socket?.readMessages!=='function'||!Array.isArray(ids)||!ids.length)return false;
  const socket=s.socket;s.busy++;try{await socket.readMessages([...new Set(ids)].slice(0,200).map(id=>({remoteJid,id,fromMe:false})));return true;}catch{return false;}finally{s.busy--;}
 }
 async function avatar(id,customer,verifiedPhone=''){
  const s=get(id),to=jid(customer);
  if(!to||!s.socket||s.state!=='WORKING'||s.networkLost||s.transport?.closed||typeof s.socket.profilePictureUrl!=='function')throw Error('头像不可用');
  const socket=s.socket,current=()=>s.socket===socket&&s.state==='WORKING'&&!s.networkLost&&!s.transport?.closed;
  s.busy++;try{
   let pn='';try{if(customer.startsWith('lid:'))pn=phoneFromJid(await socket.signalRepository?.lidMapping?.getPNForLID(to));}catch{}
   const verified=typeof verifiedPhone==='string'&&/^\d{7,15}$/.test(verifiedPhone)?verifiedPhone:'';
   // A current socket mapping wins over a persisted mapping. Never guess a number from the LID.
   let alternate=customer.startsWith('lid:')?jid(pn||verified):'';
   // Some contacts only expose their picture through the verified LID address.
   // Use the session mapping, never infer an alias from digits.
   if(!customer.startsWith('lid:'))try{
    const mapped=await socket.signalRepository?.lidMapping?.getLIDForPN(to);
    if(typeof mapped==='string'&&/^\d{5,30}(?::\d+)?@lid$/.test(mapped))alternate=mapped;
   }catch{}
   for(const address of [...new Set([to,alternate].filter(Boolean))])for(const kind of ['preview','image']){
    if(!current())throw Error('头像连接已变化');
    try{const url=await socket.profilePictureUrl(address,kind,5000);if(url&&current())return url;}catch{}
   }
   throw Error('头像不可用');
  }finally{s.busy--;}
 }
 async function download(id,asset,maxBytes=MAX){
  const limit=mediaLimit(maxBytes);if(Number(asset?.size)>limit)throw Error('附件过大');
  const s=get(id);if(!s.lib||!s.socket||s.state!=='WORKING'||s.networkLost||s.transport?.closed||typeof asset.raw!=='string'||asset.raw.length>256*1024)throw Error('附件不可用');
  const msg=JSON.parse(asset.raw,s.lib.BufferJSON?.reviver);
  s.busy++;try{
   const socket=s.socket,lib=s.lib,transport=s.transport;
   return await readNativeAttachment(signal=>{
    const options=transport?{dispatcher:transport.dispatcher,agent:transport.dispatcher,redirect:'error',signal}:{signal};
    const reuploadRequest=(...args)=>{if(signal.aborted||s.socket!==socket)throw Error('附件下载已取消');return socket.updateMediaMessage(...args);};
    return lib.downloadMediaMessage(msg,'stream',{options,signal,...(transport?{dispatcher:transport.dispatcher,agent:transport.dispatcher}:{}),fetchOpts:options},{logger:lib.logger,reuploadRequest});
   },asset.mime,asset.name,45000,limit);
  }finally{s.busy--;}
 }
 return {start,stop,forget,action,qr,status,receptionReady:id=>status(id).ok&&!sessions.get(id)?.historyWaiting&&!sessions.get(id)?.ingestRows,send,read,download,avatar,checkNetwork,canConfigure:id=>{const s=get(id);return !s.busy&&!s.socket&&!s.timer&&['STOPPED','FAILED','LOGGED_OUT','AUTH_SAVE_FAILED','CONNECTION_REPLACED','ACCESS_DENIED','AUTH_REQUIRED'].includes(s.state);},idle:id=>id===undefined?[...sessions.values()].every(s=>!s.busy):!sessions.get(id)?.busy,close:()=>{closed=true;for(const id of sessions.keys())stop(id);sessions.clear();}};
}
module.exports={createNative,parse,jid};
